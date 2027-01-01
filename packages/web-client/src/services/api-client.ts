import { useAuthStore } from '../store/auth.js';
import { noAnswerMessage, serverMessage } from '../utils/server-message.js';

const BASE_URL = '/api';
const REQUEST_TIMEOUT_MS = 30_000;
/** A read refused for too many requests is sent once more when the server asks for a wait no longer than this. */
const RETRY_MAX_WAIT_S = 10;

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    /** 409 of a file save: the version the file has now. */
    public readonly currentVersion?: string,
    /** `message` is our own text in the user's language, not the server's. */
    public readonly translated = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** An error of the request itself, in words; anything our own code throws stays what it is. */
function inWords(err: unknown): never {
  const text = noAnswerMessage(err);
  throw text ? new ApiError('Network', text, 0, undefined, true) : err;
}

async function request<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const token = useAuthStore.getState().token;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // Timeout via AbortController
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new DOMException('No answer in time', 'TimeoutError')), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    }).catch(inWords);

    // 204 No Content (deletes) has no body to parse.
    const json = res.status === 204 ? {} : res.ok ? await res.json().catch(inWords) : await res.json().catch(() => ({}));

    if (!res.ok) {
      const wait = Number(res.headers.get('Retry-After') ?? NaN);
      if (res.status === 429 && retry && !options.method && wait <= RETRY_MAX_WAIT_S) {
        await new Promise((r) => setTimeout(r, wait * 1000));
        return await request<T>(path, options, false);
      }
      // Auto-logout on expired/invalid token (use store flag to prevent multiple redirects)
      if (res.status === 401 && token) {
        const store = useAuthStore.getState();
        if (store.token) {
          store.clearAuth();
          // Come back here after signing in again (e.g. the OAuth consent page).
          const here = window.location.pathname + window.location.search;
          window.location.href = here.startsWith('/login') ? '/login' : `/login?next=${encodeURIComponent(here)}`;
        }
      }
      // Normalize Express error codes (e.g. "Bad Request" → "BadRequest") so they
      // map to a stable translation key in errors.* namespace.
      const rawCode = (json.error as string | undefined) ?? `Status${res.status}`;
      const code = rawCode.replace(/\s+/g, '');
      const { text, known } = serverMessage(json, res.status, !!token);
      throw new ApiError(code, text, res.status, json.currentVersion, known);
    }
    return json.data as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

export const api = {
  auth: {
    login: (email: string, password: string) =>
      request<{ accessToken: string; user: import('@systemodel/shared-types').User }>('/auth/login', {
        method: 'POST', body: JSON.stringify({ email, password }),
      }),
    register: (email: string, password: string, name: string) =>
      request<{ user: import('@systemodel/shared-types').User; message: string }>('/auth/register', {
        method: 'POST', body: JSON.stringify({ email, password, name }),
      }),
    me: () => request<import('@systemodel/shared-types').User>('/auth/me'),
    google: (credential: string) =>
      request<{ accessToken: string; user: import('@systemodel/shared-types').User }>('/auth/google', {
        method: 'POST', body: JSON.stringify({ credential }),
      }),
    resendVerify: (email: string) => request<{ message: string }>('/auth/resend-verify', {
      method: 'POST', body: JSON.stringify({ email }),
    }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ message: string }>('/auth/password', {
        method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }),
      }),
    forgotPassword: (email: string) =>
      request<{ message: string }>('/auth/forgot-password', {
        method: 'POST', body: JSON.stringify({ email }),
      }),
    resetPassword: (token: string, newPassword: string) =>
      request<{ message: string }>('/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token, newPassword }),
      }),
  },
  projects: {
    list: () => request<import('@systemodel/shared-types').Project[]>('/projects'),
    create: (name: string, description?: string, parentId?: string, projectType?: import('@systemodel/shared-types').ProjectType, startupId?: string) =>
      request<import('@systemodel/shared-types').Project>('/projects', {
        method: 'POST', body: JSON.stringify({ name, description, parentId, projectType, startupId }),
      }),
    /** Personal project of a plan draft, linked as its link says; `created: false`: this draft already had one. */
    createFromPlan: (name: string, planDraft: string) =>
      request<{ id: string; created: boolean }>('/projects/from-plan', {
        method: 'POST', body: JSON.stringify({ name, planDraft }),
      }),
    get: (id: string) => request<import('@systemodel/shared-types').Project>(`/projects/${id}`),
    /** The project with this SysML v2 API id and its main file; `fileId: null`: undecided. */
    byApiId: (apiId: string) =>
      request<{ projectId: string; fileId: string | null }>(`/projects/by-api-id/${encodeURIComponent(apiId)}`),
    rename: (id: string, name: string, description?: string) =>
      request<import('@systemodel/shared-types').Project>(`/projects/${id}`, {
        method: 'PATCH', body: JSON.stringify({ name, description }),
      }),
    delete: (id: string) => request<void>(`/projects/${id}`, { method: 'DELETE' }),
    download: (id: string) => `${BASE_URL}/projects/${id}/download`,
    setPayandaLink: (id: string, linked: boolean) =>
      request<import('@systemodel/shared-types').Project>(`/projects/${id}/payanda`, {
        method: 'PATCH', body: JSON.stringify({ linked }),
      }),
    /** Owner: who a personal project is shared with. */
    shares: {
      list: (id: string) =>
        request<import('@systemodel/shared-types').ProjectShare[]>(`/projects/${id}/shares`),
      create: (id: string, email: string, role: import('@systemodel/shared-types').ProjectShareRole) =>
        request<import('@systemodel/shared-types').ProjectShare>(`/projects/${id}/shares`, {
          method: 'POST', body: JSON.stringify({ email, role }),
        }),
      updateRole: (id: string, shareId: string, role: import('@systemodel/shared-types').ProjectShareRole) =>
        request<import('@systemodel/shared-types').ProjectShare>(`/projects/${id}/shares/${shareId}`, {
          method: 'PATCH', body: JSON.stringify({ role }),
        }),
      confirm: (id: string, shareId: string) =>
        request<import('@systemodel/shared-types').ProjectShare>(`/projects/${id}/shares/${shareId}/confirm`, {
          method: 'POST', body: '{}',
        }),
      revoke: (id: string, shareId: string) =>
        request<void>(`/projects/${id}/shares/${shareId}`, { method: 'DELETE' }),
    },
  },
  /** Invited person: answer invitations and leave shared projects. */
  projectShares: {
    invitations: () =>
      request<import('@systemodel/shared-types').ProjectShareInvitation[]>('/project-shares/invitations'),
    awaitingConfirmation: () =>
      request<import('@systemodel/shared-types').ProjectShareAwaiting[]>('/project-shares/awaiting-confirmation'),
    accept: (shareId: string) =>
      request<{ projectId: string; role: import('@systemodel/shared-types').ProjectShareRole }>(
        `/project-shares/${shareId}/accept`, { method: 'POST', body: '{}' }),
    decline: (shareId: string) =>
      request<void>(`/project-shares/${shareId}/decline`, { method: 'POST', body: '{}' }),
    leave: (shareId: string) =>
      request<void>(`/project-shares/${shareId}`, { method: 'DELETE' }),
  },
  files: {
    list: (projectId: string) =>
      request<import('@systemodel/shared-types').SysMLFile[]>(`/projects/${projectId}/files`),
    /** The project's other files with their text. */
    context: (projectId: string, fileId: string) =>
      request<{ name: string; content: string }[]>(`/projects/${projectId}/files/context/${fileId}`),
    create: (projectId: string, name: string, content: string) =>
      request<import('@systemodel/shared-types').SysMLFile>(`/projects/${projectId}/files`, {
        method: 'POST', body: JSON.stringify({ name, content }),
      }),
    get: (projectId: string, fileId: string) =>
      request<import('@systemodel/shared-types').SysMLFile>(`/projects/${projectId}/files/${fileId}`),
    /** Refused with a 409 when the file no longer has `baseVersion`. */
    update: (projectId: string, fileId: string, content: string, baseVersion?: string) =>
      request<import('@systemodel/shared-types').SysMLFile>(`/projects/${projectId}/files/${fileId}`, {
        method: 'PUT', body: JSON.stringify({ content, baseVersion }),
      }),
    /** Checks the part numbers of the saved file; only warns, a save never depends on it. */
    partNumbers: (projectId: string, fileId: string) =>
      request<import('@systemodel/shared-types').PartNumberReport>(`/projects/${projectId}/files/${fileId}/part-numbers`),
    rename: (projectId: string, fileId: string, name: string) =>
      request<import('@systemodel/shared-types').SysMLFile>(`/projects/${projectId}/files/${fileId}`, {
        method: 'PATCH', body: JSON.stringify({ name }),
      }),
    delete: (projectId: string, fileId: string) =>
      request<void>(`/projects/${projectId}/files/${fileId}`, { method: 'DELETE' }),
    download: (projectId: string, fileId: string) =>
      `${BASE_URL}/projects/${projectId}/files/${fileId}/download`,
    move: (projectId: string, fileId: string, targetProjectId: string) =>
      request<import('@systemodel/shared-types').SysMLFile>(`/projects/${projectId}/files/${fileId}/move`, {
        method: 'POST', body: JSON.stringify({ targetProjectId }),
      }),
  },
  aiKeys: {
    list: () => request<AiKeyInfo[]>('/ai/keys'),
    save: (provider: string, apiKey: string, model: string) =>
      request<AiKeySaveResult>('/ai/keys', {
        method: 'POST', body: JSON.stringify({ provider, apiKey, model }),
      }),
    updateModel: (provider: string, model: string) =>
      request<{ provider: string; model: string }>(`/ai/keys/${provider}`, {
        method: 'PATCH', body: JSON.stringify({ model }),
      }),
    remove: (provider: string) =>
      request<{ success: boolean }>(`/ai/keys/${provider}`, { method: 'DELETE' }),
  },
  admin: {
    syncExamples: () =>
      request<{ message: string }>('/admin/sync-examples', { method: 'POST' }),
    listUsers: () =>
      request<import('@systemodel/shared-types').User[]>('/admin/users'),
    listUserProjects: (userId: string) =>
      request<{ user: { id: string; name: string; email: string }; projects: Array<{ id: string; displayId: string; name: string; description?: string; projectType: string; createdAt: string; updatedAt: string; _count: { files: number; children: number } }> }>(`/admin/users/${userId}/projects`),
    listProjectFiles: (projectId: string) =>
      request<Array<{ id: string; displayId: string; name: string; size: number; createdAt: string; updatedAt: string }>>(`/admin/projects/${projectId}/files`),
    readFile: (fileId: string) =>
      request<{ id: string; displayId: string; name: string; content: string; size: number; projectId: string }>(`/admin/files/${fileId}`),
  },
  bugReports: {
    create: (description: string, pageUrl: string, screenshot?: string) =>
      request<BugReportInfo>('/bug-reports', {
        method: 'POST', body: JSON.stringify({ description, pageUrl, screenshot }),
      }),
    list: (status?: string, page = 1, limit = 20) =>
      request<{ reports: BugReportInfo[]; total: number }>(`/bug-reports?${new URLSearchParams({
        ...(status ? { status } : {}), page: String(page), limit: String(limit),
      })}`),
    updateStatus: (id: string, status: string) =>
      request<BugReportInfo>(`/bug-reports/${id}`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      }),
    delete: (id: string) =>
      request<void>(`/bug-reports/${id}`, { method: 'DELETE' }),
  },
  mcpTokens: {
    list: () => request<McpTokenInfo[]>('/mcp-tokens'),
    create: (name: string, expiresInDays?: number) =>
      request<McpTokenCreated>('/mcp-tokens', {
        method: 'POST',
        body: JSON.stringify({ name, expiresInDays }),
      }),
    revoke: (id: string) =>
      request<{ success: boolean }>(`/mcp-tokens/${id}`, { method: 'DELETE' }),
  },
  oauth: {
    request: (id: string) => request<OAuthConsentInfo>(`/oauth/requests/${encodeURIComponent(id)}`),
    decide: (requestId: string, approve: boolean) =>
      request<{ redirectUrl: string }>('/oauth/consent', {
        method: 'POST', body: JSON.stringify({ request: requestId, approve }),
      }),
    connections: () => request<OAuthConnection[]>('/oauth/connections'),
    disconnect: (clientId: string) =>
      request<{ revoked: boolean }>(`/oauth/connections/${encodeURIComponent(clientId)}`, { method: 'DELETE' }),
  },
  startups: {
    list: () => request<import('@systemodel/shared-types').Startup[]>('/startups'),
    create: (name: string, slug: string) =>
      request<import('@systemodel/shared-types').Startup>('/startups', {
        method: 'POST', body: JSON.stringify({ name, slug }),
      }),
    get: (id: string) => request<import('@systemodel/shared-types').Startup>(`/startups/${id}`),
    update: (id: string, data: { name?: string; slug?: string }) =>
      request<import('@systemodel/shared-types').Startup>(`/startups/${id}`, {
        method: 'PATCH', body: JSON.stringify(data),
      }),
    delete: (id: string) => request<void>(`/startups/${id}`, { method: 'DELETE' }),
    members: {
      list: (startupId: string) =>
        request<import('@systemodel/shared-types').StartupMember[]>(`/startups/${startupId}/members`),
      add: (startupId: string, email: string, role: import('@systemodel/shared-types').StartupRole) =>
        request<import('@systemodel/shared-types').StartupMember>(`/startups/${startupId}/members`, {
          method: 'POST', body: JSON.stringify({ email, role }),
        }),
      updateRole: (startupId: string, userId: string, role: import('@systemodel/shared-types').StartupRole) =>
        request<import('@systemodel/shared-types').StartupMember>(`/startups/${startupId}/members/${userId}`, {
          method: 'PATCH', body: JSON.stringify({ role }),
        }),
      remove: (startupId: string, userId: string) =>
        request<void>(`/startups/${startupId}/members/${userId}`, { method: 'DELETE' }),
    },
    invitations: {
      list: (startupId: string) =>
        request<StartupInvitation[]>(`/startups/${startupId}/invitations`),
      revoke: (startupId: string, invitationId: string) =>
        request<void>(`/startups/${startupId}/invitations/${invitationId}`, { method: 'DELETE' }),
    },
  },
  elementLocks: {
    list: (projectId: string, fileId: string) =>
      request<import('@systemodel/shared-types').ElementLock[]>(
        `/projects/${projectId}/element-locks/files/${fileId}/locks`,
      ),
    checkOut: (projectId: string, fileId: string, elementName: string) =>
      request<import('@systemodel/shared-types').ElementLock>(
        `/projects/${projectId}/element-locks/files/${fileId}/locks`,
        { method: 'POST', body: JSON.stringify({ elementName }) },
      ),
    checkIn: (projectId: string, fileId: string, elementName: string) =>
      request<void>(
        `/projects/${projectId}/element-locks/files/${fileId}/locks/${encodeURIComponent(elementName)}`,
        { method: 'DELETE' },
      ),
    forceCheckIn: (projectId: string, fileId: string, elementName: string) =>
      request<void>(
        `/projects/${projectId}/element-locks/files/${fileId}/locks/${encodeURIComponent(elementName)}/force`,
        { method: 'DELETE' },
      ),
    auditLog: (projectId: string, opts?: { fileId?: string; limit?: number; offset?: number }) =>
      request<import('@systemodel/shared-types').AuditLogEntry[]>(
        `/projects/${projectId}/element-locks/audit-log?${new URLSearchParams({
          ...(opts?.fileId ? { fileId: opts.fileId } : {}),
          ...(opts?.limit ? { limit: String(opts.limit) } : {}),
          ...(opts?.offset ? { offset: String(opts.offset) } : {}),
        })}`,
      ),
  },
  notifications: {
    list: (unread?: boolean) =>
      request<import('@systemodel/shared-types').LockNotification[]>(
        `/notifications${unread ? '?unread=true' : ''}`,
      ),
    unreadCount: () => request<{ count: number }>('/notifications/unread-count'),
    create: (elementName: string, fileId: string) =>
      request<import('@systemodel/shared-types').LockNotification>('/notifications', {
        method: 'POST', body: JSON.stringify({ elementName, fileId }),
      }),
    markRead: (id: string) =>
      request<import('@systemodel/shared-types').LockNotification>(`/notifications/${id}/read`, {
        method: 'PATCH',
      }),
    markAllRead: () =>
      request<{ success: boolean }>('/notifications/mark-all-read', { method: 'POST' }),
  },
  users: {
    updatePreferences: (preferredLanguage: 'tr' | 'en') =>
      request<{ id: string; preferredLanguage: string | null }>('/users/me/preferences', {
        method: 'PATCH', body: JSON.stringify({ preferredLanguage }),
      }),
    // Renderer feature flags. PATCH semantics: `true`/`false` set the override,
    // `null` clears it so the next read falls back to the global default. Send
    // null on toggle-off rather than false to preserve "ben kararsızım, global'i
    // kullan" semantics if the global default ever flips to true.
    getFeatureFlags: () =>
      request<import('@systemodel/shared-types').FeatureFlags>('/users/me/feature-flags'),
    setFeatureFlags: (patch: Partial<Record<import('@systemodel/shared-types').RendererFlag, boolean | null>>) =>
      request<import('@systemodel/shared-types').FeatureFlags>('/users/me/feature-flags', {
        method: 'PATCH', body: JSON.stringify(patch),
      }),
  },
};

export interface AiKeyInfo {
  id: string;
  provider: string;
  maskedKey: string;
  model: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiKeySaveResult {
  provider: string;
  maskedKey: string;
  model: string;
}

export interface OAuthConsentInfo {
  clientName: string;
  /** 'signin': the client only learns the user's id, name and email. */
  kind?: 'mcp' | 'signin';
  redirectHost: string;
  scopes: string[];
  resource: string;
  expiresAt: string;
}

export interface OAuthConnection {
  clientId: string;
  clientName: string;
  redirectHost: string;
  connectedAt: string;
  lastUsedAt: string | null;
}

export interface McpTokenInfo {
  id: string;
  name: string;
  token: string;
  /** null: full MCP token; 'sysml-api:read': SysML v2 API read-only; 'payanda:metadata-write': Payanda write-back only */
  scope?: string | null;
  lastUsed: string | null;
  expiresAt: string | null;
  revoked: boolean;
  createdAt: string;
}

export interface McpTokenCreated {
  id: string;
  name: string;
  token: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface StartupInvitation {
  id: string;
  startupId: string;
  email: string;
  role: string;
  invitedBy: string;
  createdAt: string;
}

export interface BugReportInfo {
  id: string;
  userId: string;
  user?: { id: string; name: string; email: string };
  description: string;
  screenshot: string | null;
  pageUrl: string;
  status: string;
  createdAt: string;
}
