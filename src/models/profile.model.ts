import { Company, JobLocation, JobTitle, Tag } from "./job.model";

export interface Resume {
  id?: string;
  profileId?: string;
  title: string;
  createdAt?: Date;
  updatedAt?: Date;
  ContactInfo?: ContactInfo;
  ResumeSections?: ResumeSection[];
  FileId?: string;
  File?: File;
  reviewData?: string | null;
  // Attached (Job.resumeId) plus matched (Job.matchResumeId), de-duplicated —
  // computed by getResumeJobCounts and present only on list rows. _count.Job
  // below covers the attached relation alone and under-reports.
  jobCount?: number;
  _count?: {
    Job?: number;
    ResumeSections?: number;
  };
}

export interface File {
  id?: string;
  fileName: string;
  filePath: string;
  fileType: string;
  uploadedAt?: Date;
  Resume?: Resume;
}

export interface ContactInfo {
  id?: string;
  createdAt: Date;
  updatedAt: Date;
  resumeId: string;
  firstName: string;
  lastName: string;
  headline: string;
  email?: string;
  phone?: string;
  address?: string;
  url1?: string;
  url1Label?: string;
  url2?: string;
  url2Label?: string;
}

export enum SectionType {
  SUMMARY = "summary",
  EXPERIENCE = "experience",
  EDUCATION = "education",
  LICENSE = "license",
  CERTIFICATION = "certification",
  COURSE = "course",
  PROJECT = "project",
  OTHER = "other",
  SKILLS = "skills",
}

export interface Skill {
  id?: string;
  category?: string | null;
  order: number;
  tagId: string;
  Tag: Tag;
}

export interface Summary {
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  content: string;
}

export interface SummarySectionForm {
  id?: string;
  resumeId: string;
  sectionTitle: string;
  sectionType: string;
  content: string;
}

export interface LicenseOrCertification {
  id?: string;
  title: string;
  organization: string;
  issueDate?: Date;
  expirationDate?: Date;
  credentialUrl?: string;
}

export interface ResumeSection {
  id?: string;
  resumeId: string;
  sectionTitle: string;
  sectionType: SectionType;
  summary?: Summary;
  workExperiences?: WorkExperience[];
  educations?: Education[];
  licenseOrCertifications?: LicenseOrCertification[];
  skills?: Skill[];
}

export interface WorkExperience {
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  Company: Company;
  jobTitle: JobTitle;
  location: JobLocation;
  startDate: Date;
  endDate: Date;
  currentJob?: Boolean;
  description: string;
}

export interface Education {
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  institution: string;
  degree: string;
  fieldOfStudy: string;
  startDate: Date;
  endDate?: Date;
  description?: string;
  location: JobLocation;
}

export interface CoverLetter {
  id?: string;
  profileId?: string;
  title: string;
  content: string;
  createdAt?: Date;
  updatedAt?: Date;
  // Snapshot of the job it was generated for (null for manually-created
  // letters), so it stays reviewable after the job is deleted.
  jobTitle?: string | null;
  company?: string | null;
  // Snapshot of the resume used to generate this letter (not a FK, may point
  // at a since-deleted resume), so it stays reviewable if the resume changes
  // or is removed later.
  resumeId?: string | null;
  resumeTitle?: string | null;
  // Jobs currently linking back to this letter. Empty once the job that
  // generated it has been deleted (or it was never job-linked).
  Job?: { id: string }[];
  _count?: {
    Job?: number;
  };
}

export type ProfileDocumentType = "resume" | "cover-letter";

export interface ProfileDocument {
  id: string;
  title: string;
  type: ProfileDocumentType;
  createdAt: Date;
  updatedAt: Date;
  jobCount: number;
  FileId?: string;
  content?: string;
  isDefault?: boolean;
  sectionCount?: number;
}
