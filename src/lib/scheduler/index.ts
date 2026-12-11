import cron, { ScheduledTask } from "node-cron";
import { SCHEDULER_CONSTANTS } from "@/lib/constants";
import db from "@/lib/db";
import { runAutomation, AutomationAlreadyRunningError } from "@/lib/scraper";
import { RETIRED_BOARDS, type JobBoard } from "@/models/automation.model";
import { SCHEDULE_TIMEZONE } from "@/lib/scraper/schedule";
import { log } from "@/lib/telemetry";

let scheduledTask: ScheduledTask | null = null;

// A failure that belongs to the database rather than to any one automation:
// the file is read-only, the disk is full, or the connection is gone. These
// are worth separating out because they fail identically for every automation
// in the tick, and because they strike *before* runAutomation can create its
// run row — so the usual failure path, which finalizes the run as "failed" and
// advances nextRunAt, never gets to execute. The automation therefore stays
// due forever and the scheduler retries the whole set on every tick.
//
// The practical damage is invisibility: with no run row written there is
// nothing on the Automations page to see, so the only symptom is "it stopped
// running" plus thousands of identical log lines. Recognising the shape lets
// the tick give up early and say something actionable once.
export function isDatabaseUnwritableError(error: unknown): boolean {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase();
  return (
    // SQLITE_READONLY (extended code 8) — permissions on the database file or
    // its directory, or a filesystem mounted read-only.
    message.includes("readonly database") ||
    message.includes("attempt to write a readonly") ||
    // SQLITE_FULL / ENOSPC.
    message.includes("database or disk is full") ||
    // Prisma: P1008 timeout, P1017 connection closed, P2024 pool exhausted.
    message.includes("p1008") ||
    message.includes("p1017") ||
    message.includes("p2024")
  );
}

// Several automations can now share a slot, and the loop below runs them one
// after another. A chain can therefore outlast the tick interval, so this
// guard keeps the next tick from starting a second chain over the top of the
// first — the whole point of "run them in series".
let chainInFlight = false;

async function runDueAutomations() {
  const now = new Date();

  if (chainInFlight) {
    log.info("[Scheduler] Previous chain still running, skipping tick", {
      "scheduler.checked_at": now.toISOString(),
    });
    return;
  }
  chainInFlight = true;

  log.info("[Scheduler] Checking for due automations", {
    "scheduler.checked_at": now.toISOString(),
  });

  try {
    const dueAutomations = await db.automation.findMany({
      where: {
        status: "active",
        nextRunAt: { lte: now },
        // Only a retired board (jsearch) is excluded — a custom catalog
        // board resolves its provider dynamically at run time (see
        // resolveAtsProvider in ats/registry.ts), so it must stay eligible
        // here too, not just the six built-in boards.
        jobBoard: { notIn: RETIRED_BOARDS },
      },
      include: {
        resume: true,
      },
      // Oldest first, so a shared slot has a stable, explainable order: the
      // automation you set up first runs first. Without this the order is
      // whatever SQLite happens to return.
      orderBy: { createdAt: "asc" },
    });

    if (dueAutomations.length === 0) {
      log.info("[Scheduler] No automations due to run");
      return;
    }

    log.info("[Scheduler] Found automations to run", {
      "scheduler.due_count": dueAutomations.length,
    });

    for (const automation of dueAutomations) {
      if (!automation.resume) {
        log.info("[Scheduler] Skipping automation - no resume", {
          "automation.id": automation.id,
          "automation.name": automation.name,
        });
        await db.automationRun.create({
          data: {
            automationId: automation.id,
            status: "failed",
            errorMessage: "resume_missing",
            completedAt: new Date(),
          },
        });
        continue;
      }

      // Skip if a run (manual or scheduled) is already in flight for this
      // automation. Logger/cancel state is keyed by automationId, so overlapping
      // runs would clobber each other.
      const activeRun = await db.automationRun.findFirst({
        where: {
          automationId: automation.id,
          status: { in: ["running", "cancelling"] },
        },
        select: { id: true },
      });
      if (activeRun) {
        log.info("[Scheduler] Skipping automation - run already in progress", {
          "automation.id": automation.id,
          "automation.name": automation.name,
        });
        continue;
      }

      try {
        log.info("[Scheduler] Running automation", {
          "automation.id": automation.id,
          "automation.name": automation.name,
        });
        const result = await runAutomation({
          id: automation.id,
          userId: automation.userId,
          name: automation.name,
          jobBoard: automation.jobBoard as JobBoard,
          keywords: automation.keywords,
          location: automation.location,
          sourceConfig: automation.sourceConfig,
          resumeId: automation.resumeId,
          matchThreshold: automation.matchThreshold,
          scheduleHour: automation.scheduleHour,
          scheduleMinute: automation.scheduleMinute,
          nextRunAt: automation.nextRunAt,
          lastRunAt: automation.lastRunAt,
          status: automation.status as "active" | "paused",
          createdAt: automation.createdAt,
          updatedAt: automation.updatedAt,
        });
        log.info("[Scheduler] Automation completed", {
          "automation.id": automation.id,
          "automation.name": automation.name,
          "run.status": result.status,
          "run.jobs_saved": result.jobsSaved,
        });
      } catch (error) {
        if (error instanceof AutomationAlreadyRunningError) {
          log.info("[Scheduler] Skipping automation - run already in progress", {
            "automation.id": automation.id,
            "automation.name": automation.name,
          });
          continue;
        }
        const message = error instanceof Error ? error.message : "Unknown error";

        // Nothing automation-specific went wrong, so there is no point working
        // through the remaining ones: they will fail at the same statement.
        // Abandon the tick and say why in one line that names the fix. The
        // next tick retries, so a transient pool timeout recovers on its own.
        if (isDatabaseUnwritableError(error)) {
          log.error(
            "[Scheduler] Aborting tick - the database is not writable. No run was recorded. If JobSync runs in Docker, check that the directory bind-mounted at /data is writable by uid 1001 (the nextjs user).",
            {
              "automation.id": automation.id,
              "automation.name": automation.name,
              "scheduler.remaining": dueAutomations.length,
              error: message,
            },
          );
          return;
        }

        log.error("[Scheduler] Automation failed", {
          "automation.id": automation.id,
          "automation.name": automation.name,
          error: message,
        });
      }
    }
  } catch (error) {
    log.error("[Scheduler] Error running due automations", {
      error: String(error),
    });
  } finally {
    // Must release even on the error path, or one bad tick wedges the
    // scheduler until the process restarts.
    chainInFlight = false;
  }
}

export function startScheduler() {
  if (!SCHEDULER_CONSTANTS.ENABLED) {
    log.info("[Scheduler] Disabled via SCHEDULER_CONSTANTS.ENABLED");
    return;
  }

  if (scheduledTask) {
    log.info("[Scheduler] Already running");
    return;
  }

  const cronExpression = SCHEDULER_CONSTANTS.CRON_EXPRESSION;

  if (!cron.validate(cronExpression)) {
    log.error("[Scheduler] Invalid cron expression", {
      "scheduler.cron": cronExpression,
    });
    return;
  }

  log.info("[Scheduler] Starting", { "scheduler.cron": cronExpression });

  // Pinned to the schedule zone rather than process.env.TZ: slots are stored
  // as Cairo wall-clock readings, so the tick that fires them belongs on the
  // same clock. (With a */5 expression the zone barely matters, but it would
  // the moment anyone tightens the expression to specific hours.)
  scheduledTask = cron.schedule(cronExpression, runDueAutomations, {
    timezone: SCHEDULE_TIMEZONE,
  });

  log.info("[Scheduler] Started successfully");
}

export function stopScheduler() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    log.info("[Scheduler] Stopped");
  }
}

export function isSchedulerRunning(): boolean {
  return scheduledTask !== null;
}

// Marks any run stuck in "running" past the stale cutoff as failed. A hard kill
// mid-run (deploy/OOM/crash) leaves the run row in "running" forever otherwise.
export async function reapStaleRuns(): Promise<number> {
  const cutoff = new Date(Date.now() - SCHEDULER_CONSTANTS.STALE_RUN_TIMEOUT_MS);
  try {
    const result = await db.automationRun.updateMany({
      where: { status: "running", startedAt: { lt: cutoff } },
      data: {
        status: "failed",
        errorMessage: "interrupted",
        completedAt: new Date(),
      },
    });
    if (result.count > 0) {
      log.info("[Scheduler] Reaped stale running runs", {
        "scheduler.reaped_count": result.count,
      });
    }
    return result.count;
  } catch (error) {
    log.error("[Scheduler] Failed to reap stale runs", {
      error: String(error),
    });
    return 0;
  }
}

// Starts or stops the scheduler based on whether active automations exist
export async function syncSchedulerState() {
  await reapStaleRuns();
  const activeCount = await db.automation.count({ where: { status: "active" } });
  if (activeCount > 0) {
    startScheduler();
  } else {
    stopScheduler();
  }
}
