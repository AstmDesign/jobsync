import { deleteResumeById } from "@/actions/profile.actions";
import { getCurrentUser } from "@/utils/user.utils";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// The tx client handed to the $transaction callback. Only the section tables
// appear here on purpose: if deleteResumeById ever starts deleting jobs, the
// callback will throw on a missing `job` member and the test below fails.
const tx = {
  contactInfo: { deleteMany: vi.fn() },
  summary: { deleteMany: vi.fn() },
  workExperience: { deleteMany: vi.fn() },
  education: { deleteMany: vi.fn() },
  licenseOrCertification: { deleteMany: vi.fn() },
  skill: { deleteMany: vi.fn() },
  resumeSection: { deleteMany: vi.fn() },
  resume: { delete: vi.fn() },
};

vi.mock("@prisma/client", () => {
  const mPrismaClient = {
    resume: {
      findUnique: vi.fn(),
    },
    automation: {
      count: vi.fn(),
    },
    file: {
      findFirst: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  return {
    PrismaClient: vi.fn(function () {
      return mPrismaClient;
    }),
  };
});

vi.mock("@/utils/user.utils", () => ({ getCurrentUser: vi.fn() }));

describe("deleteResumeById", () => {
  const mockUser = { id: "user-1" };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(tx).forEach((model) =>
      Object.values(model).forEach((fn: any) => fn.mockResolvedValue({})),
    );
    (getCurrentUser as any).mockResolvedValue(mockUser);
    (prisma.$transaction as any).mockImplementation((cb: any) => cb(tx));
  });

  it("deletes the resume and its sections, and never touches any job", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue({ FileId: null });
    (prisma.automation.count as any).mockResolvedValue(0);

    const result = await deleteResumeById("resume-1");

    expect(result).toEqual({ success: true });
    expect(tx.resume.delete).toHaveBeenCalledWith({
      where: { id: "resume-1", profile: { userId: mockUser.id } },
    });
    expect(tx.resumeSection.deleteMany).toHaveBeenCalledWith({
      where: { resumeId: "resume-1" },
    });
    // Job.resumeId and Job.matchResumeId are both ON DELETE SET NULL, so the
    // jobs are unlinked by the database and must never be deleted here. The tx
    // mock exposes no `job` member, so a job delete would have thrown inside
    // the callback and taken `success` down with it.
  });

  it("scopes the automation guard to the resume being deleted", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue({ FileId: null });
    (prisma.automation.count as any).mockResolvedValue(0);

    await deleteResumeById("resume-1");

    expect(prisma.automation.count).toHaveBeenCalledWith({
      where: { resumeId: "resume-1" },
    });
  });

  // Automation.resumeId is a required FK with ON DELETE RESTRICT: without this
  // pre-flight check SQLite rejects the delete with an opaque constraint error.
  it("refuses with an actionable message when one automation uses the resume", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue({ FileId: null });
    (prisma.automation.count as any).mockResolvedValue(1);

    const result = await deleteResumeById("resume-1");

    expect(result.success).toBe(false);
    expect(result.message).toBe(
      "This resume is used by 1 automation. Point it at another resume, or delete it, before deleting this resume.",
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("pluralises the refusal message for several automations", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue({ FileId: null });
    (prisma.automation.count as any).mockResolvedValue(3);

    const result = await deleteResumeById("resume-1");

    expect(result.success).toBe(false);
    expect(result.message).toBe(
      "This resume is used by 3 automations. Point them at another resume, or delete them, before deleting this resume.",
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("checks the automation guard before unlinking the attached file", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue({ FileId: "file-1" });
    (prisma.automation.count as any).mockResolvedValue(2);

    await deleteResumeById("resume-1");

    // deleteFile() is destructive on disk, so a blocked delete must not reach
    // it — the file lookup it starts with is the cheapest proxy for that.
    expect(prisma.file.findFirst).not.toHaveBeenCalled();
    expect(prisma.file.delete).not.toHaveBeenCalled();
  });

  it("rejects a resume the user does not own without counting automations", async () => {
    (prisma.resume.findUnique as any).mockResolvedValue(null);

    const result = await deleteResumeById("foreign-resume");

    expect(result).toEqual({
      success: false,
      message: "Resume not found or access denied",
    });
    expect(prisma.automation.count).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
