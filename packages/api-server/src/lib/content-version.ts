import { createHash } from 'node:crypto';

/**
 * The version of a file: the sha256 of its content. Unlike `updatedAt` it cannot be the same for two writes in one
 * millisecond, does not change when only the name does, and needs no column.
 */
export const contentVersion = (content: string) => createHash('sha256').update(content, 'utf8').digest('hex');
