/**
 * The highlight worker this install runs (`server/highlight-worker.ts`,
 * bundled with Shiki and its grammars). A checkout keeps null here and
 * highlights on the plugin's own event loop; `scripts/build-client.mjs
 * --install` overwrites this file in the install's directory with the bundle
 * it built. Never commit a built one.
 */
export const HIGHLIGHT_WORKER = null as string | null;
