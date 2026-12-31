/**
 * Where to go after signing in: `?next=` if it is a path on this site (e.g. the
 * OAuth consent page), otherwise the projects page. Never an external URL, so
 * a crafted login link cannot send the user to another site.
 */
export function safeNextPath(next: string | null): string {
  if (!next?.startsWith('/')) return '/projects';
  try {
    // As the browser reads it: it drops tabs and line breaks and takes "\" for "/", so "/<tab>/evil.example" is a host.
    const url = new URL(next, window.location.origin);
    const path = url.pathname + url.search + url.hash;
    return url.origin === window.location.origin && !path.startsWith('//') ? path : '/projects';
  } catch {
    return '/projects';
  }
}
