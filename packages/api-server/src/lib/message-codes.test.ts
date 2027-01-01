import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MESSAGE_CODES } from '@systemodel/shared-types';
import { errorHandler } from '../middleware/error.js';
import { BadRequest, Conflict, FileChanged, Forbidden, NotFound, PayloadTooLarge } from './errors.js';

const answerOf = (err: Error) => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  errorHandler(err, {} as never, res as never, vi.fn());
  return res.json.mock.calls[0][0];
};

describe('messageCode of an error answer', () => {
  it('is added; the fields other programs read stay as they were', () => {
    expect(answerOf(NotFound('File'))).toEqual({ error: 'Not Found', message: 'File not found', statusCode: 404, messageCode: 'file_not_found' });
    expect(answerOf(Forbidden())).toEqual({ error: 'Forbidden', message: 'System projects are read-only', statusCode: 403, messageCode: 'system_read_only' });
    expect(answerOf(Conflict('A file named "a.sysml" already exists in this project', 'file_name_taken', { name: 'a.sysml' }))).toEqual({
      error: 'Conflict', message: 'A file named "a.sysml" already exists in this project', statusCode: 409,
      messageCode: 'file_name_taken', messageParams: { name: 'a.sysml' },
    });
    expect(answerOf(PayloadTooLarge('x'))).toMatchObject({ message: 'x', statusCode: 413, messageCode: 'file_too_large' });
    expect(answerOf(FileChanged('v2'))).toMatchObject({ error: 'Conflict', currentVersion: 'v2', messageCode: 'file_changed' });
  });

  it('is left out where there is none', () => {
    expect(answerOf(BadRequest('Something rare'))).toEqual({ error: 'Bad Request', message: 'Something rare', statusCode: 400 });
    expect(answerOf(NotFound('Key for this provider'))).not.toHaveProperty('messageCode');
  });

  it('an answer written by hand uses a code of the list', () => {
    const src = join(__dirname, '..');
    const used = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/messageCode: '([^']+)'/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((code) => !(MESSAGE_CODES as readonly string[]).includes(code))).toEqual([]);
  });
});
