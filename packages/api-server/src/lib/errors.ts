import type { Request, Response, NextFunction } from 'express';
import { MESSAGE_CODES, type MessageCode, type MessageParams } from '@systemodel/shared-types';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Extra fields of the JSON answer. */
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** The stable id of a message, for clients that show it in the user's language. */
const coded = (messageCode?: MessageCode, messageParams?: MessageParams) =>
  (messageCode ? { messageCode, ...(messageParams ? { messageParams } : {}) } : undefined);

export const NotFound = (what: string) => {
  const code = `${what.toLowerCase().replace(/\s+/g, '_')}_not_found`;
  return new AppError(404, 'Not Found', `${what} not found`, coded(MESSAGE_CODES.find((c) => c === code)));
};
const READ_ONLY = 'System projects are read-only';
export const Forbidden = (msg = READ_ONLY, code?: MessageCode, params?: MessageParams) =>
  new AppError(403, 'Forbidden', msg, coded(code ?? (msg === READ_ONLY ? 'system_read_only' : undefined), params));
export const BadRequest = (msg: string, code?: MessageCode, params?: MessageParams) => new AppError(400, 'Bad Request', msg, coded(code, params));
export const PayloadTooLarge = (msg: string) => new AppError(413, 'Payload Too Large', msg, coded('file_too_large'));
export const Conflict = (msg: string, code?: MessageCode, params?: MessageParams) => new AppError(409, 'Conflict', msg, coded(code, params));
/** A save was based on another version than the file has now: nothing was written. */
export const FileChanged = (currentVersion: string) =>
  new AppError(409, 'Conflict', 'The file has changed since this version was read; nothing was saved', { currentVersion, ...coded('file_changed') });
export const ServiceUnavailable = (msg: string) => new AppError(503, 'Service Unavailable', msg);

/** Wraps an async route handler — eliminates try/catch in every route. */
export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}
