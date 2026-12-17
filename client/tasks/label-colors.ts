/**
 * A label the daemon gives no color (no label definitions, or a color name
 * the board has no hex for) takes one of Linear's label colors. Linear's default
 * labels keep theirs; any other starts at the color its name hashes to and
 * steps past colors already given, and past the default labels' colors while
 * others are free, so labels differ until the palette runs out. A name keeps
 * its color for the session.
 */
const FALLBACK_LABEL_COLORS = ["#5e6ad2", "#26b5ce", "#4cb782", "#f2c94c", "#f2994a", "#eb5757", "#bb87fc", "#4ea7fc", "#e879a6", "#a5876b"];
const LINEAR_DEFAULT_LABELS: Readonly<Record<string, string>> = { bug: "#eb5757", feature: "#bb87fc", improvement: "#4ea7fc" };
const fallbackColors = new Map<string, string>();

/** Normalize a workspace label name the same way Paseo's daemon does. */
export function normalizeLabelName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

/** Case- and whitespace-insensitive label identity key matching Paseo's `workspaceLabelKey`. */
export function labelKey(name: string): string {
  return normalizeLabelName(name).toLowerCase();
}

export function fallbackLabelColor(name: string): string {
  const key = labelKey(name);
  const given = fallbackColors.get(key);
  if (given) return given;
  let color = LINEAR_DEFAULT_LABELS[key];
  if (!color) {
    let hash = 0;
    for (const char of key) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) | 0;
    const start = (hash >>> 0) % FALLBACK_LABEL_COLORS.length;
    const taken = new Set(fallbackColors.values());
    const reserved = new Set([...taken, ...Object.values(LINEAR_DEFAULT_LABELS)]);
    color = FALLBACK_LABEL_COLORS[start]!;
    search: for (const skip of [reserved, taken]) {
      for (let step = 0; step < FALLBACK_LABEL_COLORS.length; step += 1) {
        const candidate = FALLBACK_LABEL_COLORS[(start + step) % FALLBACK_LABEL_COLORS.length]!;
        if (!skip.has(candidate)) {
          color = candidate;
          break search;
        }
      }
    }
  }
  fallbackColors.set(key, color);
  return color;
}
