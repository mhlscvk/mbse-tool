import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { inputError } from './input-error.js';

const schema = z.object({
  newPassword: z.string().min(8), name: z.string().min(1).max(100), email: z.string().email(),
  content: z.string().max(5), days: z.number().max(365), messages: z.array(z.object({ content: z.string().min(1) })),
});
const good = { newPassword: '12345678', name: 'a', email: 'a@b.co', content: 'x', days: 1, messages: [{ content: 'x' }] };
const of = (change: Record<string, unknown>) => {
  const r = schema.safeParse({ ...good, ...change });
  return inputError(r.success ? undefined : r.error.issues);
};

describe('which field of the request is wrong', () => {
  it.each([
    [{ newPassword: 'abc' }, { messageCode: 'field_too_short', messageParams: { field: 'newPassword', min: 8 } }],
    [{ name: '' }, { messageCode: 'field_required', messageParams: { field: 'name' } }],
    [{ name: undefined }, { messageCode: 'field_required', messageParams: { field: 'name' } }],
    [{ name: 'a'.repeat(101) }, { messageCode: 'field_too_long', messageParams: { field: 'name', max: 100 } }],
    [{ email: 'secret-value' }, { messageCode: 'field_invalid', messageParams: { field: 'email' } }],
    [{ days: 400 }, { messageCode: 'field_invalid', messageParams: { field: 'days' } }],
    [{ content: '123456' }, { messageCode: 'file_too_large' }],
    [{ messages: [{ content: '' }] }, { messageCode: 'input_invalid' }],
  ])('%j', (change, answer) => expect(of(change)).toEqual(answer));

  it('an error without issues', () => expect(inputError(undefined)).toEqual({ messageCode: 'input_invalid' }));
});
