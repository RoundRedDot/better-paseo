/**
 * Normalize MCP's structured and JSON-text transports once, before presentation.
 * Two providers add a layer of their own: Claude hands the structured result
 * over as `{ output: { ... } }`, and Antigravity sets a few `key=value` summary
 * lines ahead of the JSON text.
 */
export function readPaseoResult(output: unknown, outputText?: string): Record<string, unknown> | undefined {
  const envelope = record(output);
  const structured = record(envelope?.structuredContent);
  if (structured) return structured;
  const wrapped = envelope && Object.keys(envelope).length === 1 ? record(envelope.output) : undefined;
  if (wrapped) return wrapped;
  if (envelope && !Array.isArray(envelope.content)) return envelope;
  const text = typeof output === "string" ? output : outputText;
  if (!text) return undefined;
  const parsed = parseRecord(text);
  if (parsed) return parsed;
  // `providers_count=9\nproviders_ids=…\n\n{ … }`: the JSON starts on its own line.
  const start = text.search(/^[{]/m);
  return start > 0 ? parseRecord(text.slice(start)) : undefined;
}

function parseRecord(text: string): Record<string, unknown> | undefined {
  try { return record(JSON.parse(text)); } catch { return undefined; }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
