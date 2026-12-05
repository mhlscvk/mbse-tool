/**
 * Where to go after signing in: `?next=` if it is a path on this site (e.g. the
 * OAuth consent page), otherwise the projects page. Never an external URL, so
 * a crafted login link cannot send the user to another site.
 */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/projects';
  return next;
}
