import i18n from 'i18next';

/** An error answer of the API. Older servers send no `messageCode`. */
export interface ErrorBody {
  error?: string;
  message?: string;
  messageCode?: string;
  messageParams?: Record<string, string | number>;
}

/** Texts for answers without a JSON body (a rate limit, a proxy in front of the server) and an ended session. */
const BY_STATUS: Record<number, string> = {
  401: 'errors.Unauthorized', 413: 'errors.PayloadTooLarge', 429: 'errors.RateLimited',
  502: 'errors.Unavailable', 503: 'errors.Unavailable', 504: 'errors.Unavailable',
};

/** What to show for an error answer: our text for its code, in the user's language; else the server's own message. */
export function serverMessage(body: ErrorBody | null, status: number, signedIn = false): { text: string; known: boolean } {
  const key = `errors.codes.${body?.messageCode}`;
  if (body?.messageCode && i18n.exists(key)) return { text: i18n.t(key, body.messageParams ?? {}), known: true };
  const own = body?.message ?? body?.error;
  const byStatus = BY_STATUS[status];
  if (byStatus && (!own || (status === 401 && signedIn)) && i18n.exists(byStatus)) return { text: i18n.t(byStatus), known: true };
  return { text: own ?? `Request failed: ${status}`, known: false };
}
