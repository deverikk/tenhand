import type { ReviewComment } from "./comments";
import { isWithin } from "./paths";

/** A git project a session can change files in. */
export interface Repository {
  /** The folder it was found by. */
  path: string;
  root: string;
  files: number;
}

const inside = (root: string) => `${root}/`;

/** Comments on another project's files are kept by their full path, so neither you nor Claude mixes them up. */
export const commentFile = (root: string | null, file: string) => (root ? inside(root) + file : file);

const isFull = (file: string) => /^([a-z]:)?[\\/]/i.test(file);

/** The comments to show with one project's files, by the paths its list uses. */
export function commentsIn(comments: ReviewComment[], root: string | null): ReviewComment[] {
  if (!root) return comments.filter(({ file }) => !isFull(file));
  return comments
    .filter(({ file }) => file.startsWith(inside(root)))
    .map((comment) => ({ ...comment, file: comment.file.slice(inside(root).length) }));
}

/** Which project a file asked for elsewhere belongs to; null is the session's own. */
export const repositoryOf = (path: string, others: Repository[]) =>
  others.find(({ root }) => isWithin(path, root))?.root ?? null;
