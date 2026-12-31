import { z } from 'zod';
import { MAX_FILE_BYTES } from './constants.js';

export const email = z.string().email().transform(e => e.toLowerCase().trim());
export const password = z.string().min(8);
export const fileName = z.string().min(1).max(255);
/** `version` of a file (lib/content-version.ts) */
export const fileVersion = z.string().regex(/^[0-9a-f]{64}$/);

export const fileContent = z.string().min(1).max(MAX_FILE_BYTES);
/** Id of a plan draft in the link that opens a project; opaque here (web-client utils/plan-link.ts reads the link). */
export const planDraftId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const provider = z.enum(['anthropic', 'openai', 'gemini']);
