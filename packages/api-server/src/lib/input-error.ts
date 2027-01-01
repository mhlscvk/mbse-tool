import type { MessageCode, MessageParams } from '@systemodel/shared-types';

/** What we read of a Zod issue. */
interface Issue { code: string; path: (string | number)[]; type?: string; minimum?: unknown; maximum?: unknown; received?: unknown }

/** Which field of the request is wrong, and how: the code fields added to a validation error. Never the value sent. */
export function inputError(issues: Issue[] | undefined): { messageCode: MessageCode; messageParams?: MessageParams } {
  const issue = issues?.[0];
  const field = issue?.path[0];
  if (!issue || issue.path.length !== 1 || typeof field !== 'string') return { messageCode: 'input_invalid' };
  const text = issue.type === 'string';
  if ((issue.code === 'invalid_type' && issue.received === 'undefined') || (issue.code === 'too_small' && text && issue.minimum === 1)) {
    return { messageCode: 'field_required', messageParams: { field } };
  }
  if (issue.code === 'too_small' && text) return { messageCode: 'field_too_short', messageParams: { field, min: Number(issue.minimum) } };
  if (issue.code === 'too_big' && text) {
    return field === 'content' ? { messageCode: 'file_too_large' } : { messageCode: 'field_too_long', messageParams: { field, max: Number(issue.maximum) } };
  }
  return { messageCode: 'field_invalid', messageParams: { field } };
}
