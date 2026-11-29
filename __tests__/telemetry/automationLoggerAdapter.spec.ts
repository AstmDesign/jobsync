import { vi } from "vitest";

vi.mock("@/lib/telemetry", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// log() also writes through to AutomationRunLog so Run History survives the
// in-memory store's eviction. Stubbed here: this spec is about the telemetry
// fan-out, and the real client would need a database.
vi.mock("@/lib/db", () => ({
  default: {
    automationRunLog: { create: vi.fn(() => Promise.resolve({})) },
  },
}));

import { automationLogger } from "@/lib/automation-logger";
import { log } from "@/lib/telemetry";
import db from "@/lib/db";

describe("automation logger telemetry fan-out", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("fans an entry out to telemetry with the automation id as an attribute", () => {
    automationLogger.startRun("a1", "run-1");
    automationLogger.log("a1", "info", "Found 12 jobs", { jobBoard: "lever" });

    expect(log.info).toHaveBeenCalledWith("Found 12 jobs", {
      "automation.id": "a1",
      jobBoard: "lever",
    });
  });

  it("maps success to info and warning to warn", () => {
    automationLogger.startRun("a2", "run-2");
    automationLogger.log("a2", "success", "Saved 3 jobs");
    automationLogger.log("a2", "warning", "Ollama slow");
    automationLogger.log("a2", "error", "Scrape failed");

    expect(log.info).toHaveBeenCalledWith("Saved 3 jobs", { "automation.id": "a2" });
    expect(log.warn).toHaveBeenCalledWith("Ollama slow", { "automation.id": "a2" });
    expect(log.error).toHaveBeenCalledWith("Scrape failed", { "automation.id": "a2" });
  });

  it("still keeps the entry in the in-memory store", () => {
    automationLogger.startRun("a3", "run-3");
    automationLogger.log("a3", "info", "kept");
    expect(automationLogger.getLogs("a3").map((l) => l.message)).toContain("kept");
  });

  // The write-through is what makes an old run's logs readable at all, so it is
  // pinned here rather than left implicit.
  it("persists each entry against the run id", () => {
    automationLogger.startRun("a4", "run-4");
    automationLogger.log("a4", "error", "Scrape failed", { page: 2 });

    expect(db.automationRunLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          runId: "run-4",
          level: "error",
          message: "Scrape failed",
          metadata: JSON.stringify({ page: 2 }),
        }),
      }),
    );
  });
});
