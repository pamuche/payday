/** A problem found while reading a data file. `line` is 1-based where it applies. */
export interface Issue {
  file: string;
  line?: number;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

export function formatIssue(i: Issue): string {
  return i.line === undefined
    ? `${i.file}: ${i.message}`
    : `${i.file}:${i.line}: ${i.message}`;
}

/** Thrown by parsers that cannot continue (e.g. broken YAML or CSV syntax). */
export class DataFileError extends Error {
  constructor(readonly issue: Issue) {
    super(formatIssue(issue));
  }
}

export const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
