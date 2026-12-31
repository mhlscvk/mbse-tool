/**
 * The link that opens the "new project from a plan" form: /projects/new?name=<name>&plan_draft=<id>.
 * Both values come from outside: the name is plain text to edit, the id is opaque (the server checks its shape too,
 * api-server config/schemas.ts `planDraftId`).
 */
export const PROJECT_NAME_MAX = 200;
const PLAN_DRAFT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function readPlanLink(params: URLSearchParams): { name: string; planDraft: string | null } {
  const draft = params.get('plan_draft') ?? '';
  // Control characters (a line break in the link) would not show in the name box.
  // eslint-disable-next-line no-control-regex
  const name = (params.get('name') ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, PROJECT_NAME_MAX);
  return { name, planDraft: PLAN_DRAFT_ID.test(draft) ? draft : null };
}
