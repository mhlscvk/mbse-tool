import type { Request, Response, NextFunction } from 'express';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Extra fields of the JSON answer. */
    public details?: Record<string, string>,
  ) {
    super(message);
  }
}

export const NotFound = (what: string) => new AppError(404, 'Not Found', `${what} not found`);
export const Forbidden = (msg = 'System projects are read-only') => new AppError(403, 'Forbidden', msg);
export const BadRequest = (msg: string) => new AppError(400, 'Bad Request', msg);
export const PayloadTooLarge = (msg: string) => new AppError(413, 'Payload Too Large', msg);
export const Conflict = (msg: string) => new AppError(409, 'Conflict', msg);
/** A save was based on another version than the file has now: nothing was written. */
export const FileChanged = (currentVersion: string) =>
  new AppError(409, 'Conflict', 'The file has changed since this version was read; nothing was saved', { currentVersion });
export const ServiceUnavailable = (msg: string) => new AppError(503, 'Service Unavailable', msg);

/** Wraps an async route handler — eliminates try/catch in every route. */
export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}
