/**
 * A runaway tool output would hold the highlighter for every other block, and
 * in a checkout, where it runs on the plugin's own event loop, every other
 * request too. Code past 400 KB or 4000 lines comes back unhighlighted
 * instead.
 *
 * The line limit is separate because the heavy grammars, TypeScript and shell
 * among them, cost time quadratic in the length of one line: measured here,
 * one 1 KB line takes about 40 ms, one 4 KB line about 640 ms, and one 400 KB
 * line never finishes. A line that long is minified code or an encoded blob,
 * whose colours nobody reads, so a single over-long line makes the whole block
 * plain as well.
 */
export const MAX_CODE_BYTES = 400 * 1024;
export const MAX_CODE_LINES = 4000;
export const MAX_LINE_CHARS = 1000;
