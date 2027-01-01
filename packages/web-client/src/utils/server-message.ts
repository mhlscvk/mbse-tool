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
  if (body?.messageCode && i18n.exists(key)) {
    const params = body.messageParams ?? {};
    if (!('field' in params)) return { text: i18n.t(key, params), known: true };
    const label = `errors.fields.${params.field}`;
    return i18n.exists(label)
      ? { text: i18n.t(key, { ...params, field: i18n.t(label) }), known: true }
      : { text: i18n.t('errors.codes.input_invalid'), known: true };
  }
  const own = body?.message ?? body?.error;
  const byStatus = BY_STATUS[status];
  if (byStatus && (!own || (status === 401 && signedIn)) && i18n.exists(byStatus)) return { text: i18n.t(byStatus), known: true };
  return { text: own ?? `Request failed: ${status}`, known: false };
}

/**
 * What to show when no answer came: the browser's own error ("Failed to fetch") is English and says little.
 * Give it only what a request threw: a TypeError of our own code is not a lost connection. A cancelled request
 * (AbortError) is not a timeout either and gets no text; our time limit aborts with a TimeoutError.
 */
export function noAnswerMessage(err: unknown): string | null {
  const name = (err as { name?: string } | null)?.name;
  const key = name === 'TimeoutError' ? 'errors.Timeout'
    : name === 'TypeError' ? 'errors.Network'
      : name === 'SyntaxError' ? 'errors.Unavailable' : null;
  return key && i18n.exists(key) ? i18n.t(key) : null;
}
