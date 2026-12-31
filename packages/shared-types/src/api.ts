// REST API request/response types

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'viewer' | 'editor' | 'admin';
  emailVerified: boolean;
  preferredLanguage?: string | null;
  createdAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
}

export type ProjectType = 'SYSTEM' | 'STARTUP' | 'USER';

export interface Project {
  id: string;
  displayId: string;
  name: string;
  description?: string;
  projectType: ProjectType;
  ownerId: string;
  startupId?: string | null;
  parentId: string | null;
  depth: number;
  isSystem?: boolean;
  /** Linked to Payanda: shown there to the people who can read it here. */
  payandaLinked?: boolean;
  /** A linked project's id in Payanda (its SysML v2 API @id): plm opens it with ?proje=<payandaId>. */
  payandaId?: string;
  /** Set when the project reaches the user through a share (not their own). */
  shareRole?: ProjectShareRole | null;
  /** The accepted share that reaches this project, on the shared root only (used to leave it). */
  shareId?: string | null;
  /** Owner of a project shared with the user. */
  sharedBy?: { name: string | null; email: string };
  /** Owner's view: how many addresses the project is shared with. */
  shareCount?: number;
  createdAt: string;
  updatedAt: string;
  children?: Project[];
  _count?: { files: number; children: number };
}

/**
 * The web editor's part number check of a saved file (GET …/files/:id/part-numbers). It never blocks a save.
 * `applies` is false in a project whose part numbers nobody gives out: nothing to check there.
 */
export interface PartNumberReport {
  applies: boolean;
  /** Set when the file's numbers could not be checked: no answer, or the service refused ours. */
  unchecked: 'unavailable' | 'refused' | null;
  issues: PartNumberIssue[];
}

export interface PartNumberIssue {
  partNumber: string;
  /** Never given out, or a part of another project has it. */
  status: 'not_issued' | 'used_elsewhere';
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export type ProjectShareRole = 'VIEWER' | 'EDITOR';

/** Owner's view of one share of a personal project. */
export interface ProjectShare {
  id: string;
  email: string;
  role: ProjectShareRole;
  /** PENDING: invited. AWAITING_OWNER: the person accepted, the owner confirms. ACCEPTED: open. */
  status: ProjectShareStatus;
  /** A pending invitation past its time limit; it can no longer be accepted. */
  expired: boolean;
  createdAt: string;
  acceptedAt: string | null;
  confirmedAt: string | null;
  /** Name of the account that accepted (shown from AWAITING_OWNER on). */
  userName: string | null;
}

export type ProjectShareStatus = 'PENDING' | 'AWAITING_OWNER' | 'ACCEPTED';

/** Owner's view of a share the invited person accepted, waiting for the owner's confirmation. */
export interface ProjectShareAwaiting {
  id: string;
  projectId: string;
  projectName: string;
  email: string;
  userName: string | null;
  role: ProjectShareRole;
  acceptedAt: string | null;
}

/** Recipient's view of an invitation waiting for their answer. */
export interface ProjectShareInvitation {
  id: string;
  role: ProjectShareRole;
  /** PENDING: waits for the caller. AWAITING_OWNER: the caller accepted, the owner confirms. */
  status: 'PENDING' | 'AWAITING_OWNER';
  createdAt: string;
  projectName: string;
  invitedBy: { name: string | null; email: string };
}

export interface SysMLFile {
  id: string;
  displayId: string;
  projectId: string;
  name: string;
  content: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  /** Identifies the content; sent back as `baseVersion` with a save. Only when one file is read or saved. */
  version?: string;
}

export interface Startup {
  id: string;        // e.g. "ENT-NUMERIC-001"
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  _count?: { members: number; projects: number };
  memberRole?: StartupRole;
}

export type StartupRole = 'SITE_ADMIN' | 'STARTUP_ADMIN' | 'STARTUP_USER';

export interface StartupMember {
  id: string;
  startupId: string;
  userId: string;
  role: StartupRole;
  user?: { id: string; email?: string; name: string };
  createdAt: string;
}

export type ElementLockStatus = 'available' | 'checked_out' | 'read_only';

export interface ElementLock {
  id: string;
  displayId: string;   // e.g. "ELM-54PQ9"
  fileId: string;
  elementName: string;
  lockedBy: string;
  user?: { id: string; name: string; email: string };
  lockedAt: string;
}

export interface LockNotification {
  id: string;
  displayId: string;   // e.g. "NTF-99321"
  elementName: string;
  projectId: string;
  projectName: string;
  fileId: string;
  fileName: string;
  requesterId: string;
  holderId: string;
  requester?: { id: string; name: string; email: string };
  holder?: { id: string; name: string; email: string };
  message?: string | null;
  read: boolean;
  createdAt: string;
}

export type LockOperation = 'CHECK_OUT' | 'CHECK_IN';

export interface AuditLogEntry {
  id: string;
  projectId: string;
  fileId: string;
  elementName: string;
  userId: string;
  user?: { id: string; name: string; email: string };
  operation: LockOperation;
  createdAt: string;
}

export interface ApiError {
  error: string;
  message: string;
  statusCode: number;
}

export type ApiResponse<T> = { data: T; error?: never } | { data?: never; error: ApiError };
