/** Types for `check-privacy.mjs`, for the tests that import it. */
export interface PrivacyFinding {
  where: string;
  line: number;
  rule: string;
}

export const ALLOW_MARKER: string;
export const PLACEHOLDER_USERS: ReadonlySet<string>;
export function loadPrivateTerms(file?: string | null): string[];
export function privateTermsPath(): string | null;
export function skippedPath(file: string): boolean;
export function lineProblems(line: string, options?: { terms?: string[]; message?: boolean }): string[];
export function textFindings(text: string, where: string, options?: { terms?: string[]; message?: boolean; firstLine?: number }): PrivacyFinding[];
export function diffFindings(diff: string, where: string, options?: { terms?: string[] }): PrivacyFinding[];
export function mediaFindings(addedFiles: string[], where: string): PrivacyFinding[];
export function treeFindings(options?: { terms?: string[]; root?: string }): PrivacyFinding[];
export function pushRanges(stdin: string): string[][];
