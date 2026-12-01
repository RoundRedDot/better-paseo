/** Types for `highlight-notices.mjs`, for the tests that run it. */
export function noticeSections(text: string): { files: string[]; text: string }[];
export function renderGrammarNotices(root?: string): Promise<string>;
