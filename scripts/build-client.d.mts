/** Types for `build-client.mjs`, for the tests that run it. */
export interface ClientBuild {
  main: string;
  mainInputs: Set<string>;
  chunk: string;
  chunkInputs: Set<string>;
  chunkId: string;
  /** Each shared file and the names the chunk takes from it, or `"*"` for its whole namespace. */
  shared: Map<string, ReadonlySet<string> | "*">;
  localeManifest: Record<string, { version: string; hash: string }>;
  localePacks: Record<string, { locale: string; version: string; hash: string; messages: Record<string, unknown> }>;
}
export const HOST_EXTERNALS: string[];
export function buildClient(options?: { root?: string }): Promise<ClientBuild>;
export interface HighlightBundle {
  code: string;
  /** Files the bundle holds code from, relative to the root. */
  inputs: string[];
  /** Grammar and theme names (`tm-grammars` / `tm-themes` file stems). */
  assets: { grammars: string[]; themes: string[] };
}
export function isStagingRoot(root: string): boolean;
export function packageOf(root: string, input: string): { name: string; dir: string } | null;
export function collectNotices(root: string, inputs: Iterable<string>): string[];
export const GRAMMAR_NOTICES: string;
export function coveredFiles(text: string): Set<string>;
export function highlightAssets(root: string, inputs: Iterable<string>): Promise<HighlightBundle["assets"]>;
export function bundleHighlight(root?: string): Promise<HighlightBundle>;
export function highlightWorkerModule(code: string): string;
export const HIGHLIGHT_DEPENDENCIES_STUB: string;
export function buildHighlightDependencies(root?: string, extraInputs?: Iterable<string>): Promise<HighlightBundle & { notices: string }>;
export const INSTALL_PRUNE: string[];
export const INSTALL_KEEP: string[];
export function installOutputs(root?: string, options?: { staging?: boolean; built?: ClientBuild }): Promise<{
  built: ClientBuild;
  /** Install-relative path (with `/`) to contents. */
  files: Map<string, string>;
  highlight: (HighlightBundle & { notices: string }) | null;
  /** Top-level paths removed after writing, relative to the root. */
  remove: string[];
}>;
export function clientEntry(main: string): string;
export function chunkModule(chunkId: string, chunk: string): string;
export function sharedNames(code: string): Map<string, ReadonlySet<string> | "*">;
