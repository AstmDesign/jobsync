import prisma from "@/lib/db";
import { isResumeFilePath } from "@/lib/resumeFiles";

// Not a "use server" module: it exports selects, so it stays internal to
// src/actions/profile/ and is never imported by a client component.

// Re-exported so the existing "./shared" import in each profile module keeps
// working now that requireUser is shared with the other action directories.
export { requireUser } from "../shared";

// Canonical IDOR guard for actions that only need to confirm resume ownership
export const assertResumeOwnership = async (
  resumeId: string,
  userId: string,
) => {
  const owned = await prisma.resume.findUnique({
    where: { id: resumeId, profile: { userId } },
    select: { id: true },
  });
  if (!owned) throw new Error("Resume not found or access denied");
};

// db is the transaction client when the caller swaps a resume's file
export const createFileEntry = async (
  fileName: string | undefined,
  filePath: string | undefined,
  db: Pick<typeof prisma, "file"> = prisma,
) => {
  // Only paths built by saveResumeUpload belong here
  if (!filePath || !isResumeFilePath(filePath)) {
    throw new Error("File path is outside the resumes directory");
  }
  const newFileEntry = await db.file.create({
    data: {
      fileName: fileName!,
      filePath,
      fileType: "resume",
    },
  });
  return newFileEntry.id;
};

export const resumeListSelect = {
  id: true,
  profileId: true,
  FileId: true,
  createdAt: true,
  updatedAt: true,
  title: true,
  _count: {
    select: {
      // Deliberately NOT the "Jobs" column in the profile table. This counts
      // only the JobAttachedResume relation; see getResumeJobCounts below for
      // why that under-reports, and what the UI uses instead.
      Job: true,
      ResumeSections: true,
    },
  },
} as const;

// A resume is used by a job in two independent ways: it can be manually
// attached for applying (Job.resumeId) or it can be the CV a match score was
// produced against (Job.matchResumeId). An automation only ever sets the
// latter — it never touches resumeId — so counting the attached relation alone
// reported 0 for every resume whose jobs all came from automations, which is
// most of them.
//
// Grouping by both columns in one query keeps this to a single round trip and
// makes the overlap exact: a job that is both attached to and matched against
// the same resume is one job, not two. The group set is bounded by the number
// of distinct (resumeId, matchResumeId) pairs, so it stays tiny regardless of
// how many jobs the user has.
export const getResumeJobCounts = async (
  resumeIds: string[],
): Promise<Map<string, number>> => {
  const counts = new Map<string, number>(resumeIds.map((id) => [id, 0]));
  if (resumeIds.length === 0) return counts;

  const groups = await prisma.job.groupBy({
    by: ["resumeId", "matchResumeId"],
    where: {
      OR: [
        { resumeId: { in: resumeIds } },
        { matchResumeId: { in: resumeIds } },
      ],
    },
    _count: { _all: true },
  });

  const add = (id: string | null, n: number) => {
    if (!id) return;
    const current = counts.get(id);
    if (current === undefined) return;
    counts.set(id, current + n);
  };

  for (const group of groups) {
    const n = group._count._all;
    add(group.resumeId, n);
    // Only when it differs, or a job attached to and matched against the same
    // resume would be counted twice.
    if (group.matchResumeId !== group.resumeId) {
      add(group.matchResumeId, n);
    }
  }

  return counts;
};

// Full section tree for cloning. Unlike resumeDetailInclude this includes
// `others` and omits File/Tag joins, which a copy does not need.
export const resumeCopySelect = {
  id: true,
  profileId: true,
  title: true,
  ContactInfo: true,
  ResumeSections: {
    include: {
      summary: true,
      workExperiences: true,
      educations: true,
      licenseOrCertifications: true,
      others: true,
      skills: true,
    },
  },
} as const;
