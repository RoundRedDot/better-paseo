const HASH_LINES = /#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i;
const COLON_LINES = /:(\d+)(?::\d+)?(?:-(\d+))?$/;

export function splitFileLocation(target: string): { path: string; lineStart?: number; lineEnd?: number } {
  const match = HASH_LINES.exec(target) ?? COLON_LINES.exec(target);
  if (!match || match.index === 0) return { path: target };
  const path = target.slice(0, match.index);
  const lineStart = Number(match[1]);
  const lineEnd = Number(match[2]);
  if (!Number.isSafeInteger(lineStart) || lineStart < 1) return { path };
  return Number.isSafeInteger(lineEnd) && lineEnd >= lineStart
    ? { path, lineStart, lineEnd }
    : { path, lineStart };
}
