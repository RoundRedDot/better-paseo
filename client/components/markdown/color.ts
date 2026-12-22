import type { Token } from "../../vendor/marked";

/** A colour written in inline code, with both of its spellings. */
export interface InlineColor {
  /** How the code wrote it. */
  source: "hex" | "rgb";
  /** `#rrggbb`, or `#rrggbbaa` when translucent. */
  hex: string;
  /** `rgb(r, g, b)`, or `rgba(r, g, b, a)` when translucent: also what every React Native platform draws. */
  rgb: string;
  /** Whether the colour lets what is behind it show through. */
  translucent: boolean;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*([^()]*?)\s*\)$/i;
const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)(%?)$/;

/**
 * The colour a code span holds when the whole span is one: `#rgb`, `#rgba`,
 * `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` with commas or the space and
 * slash syntax. Channels out of range, `none`, `calc()` and anything else read
 * as code, as GitHub does, so a mistyped value never shows a guessed swatch.
 */
export function inlineColor(text: string): InlineColor | null {
  if (text.length > 48) return null;
  const value = text.trim();
  if (HEX.test(value)) return hexColor(value.slice(1).toLowerCase());
  const call = RGB.exec(value);
  return call ? rgbColor(call[1] ?? "") : null;
}

/** The other spelling of the colour: RGB for code written in hex, hex for code written as `rgb()`. */
export function convertedColor(color: InlineColor): string {
  return color.source === "hex" ? color.rgb : color.hex;
}

function hexColor(digits: string): InlineColor {
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join("") : digits;
  const byte = (at: number) => Number.parseInt(full.slice(at, at + 2), 16);
  const alpha = full.length === 8 ? byte(6) / 255 : 1;
  return describe("hex", [byte(0), byte(2), byte(4)], alpha);
}

function rgbColor(body: string): InlineColor | null {
  let channels: string[];
  let alpha: string | undefined;
  if (body.includes(",")) {
    // Legacy syntax: three or four comma-separated values, no slash.
    if (body.includes("/")) return null;
    const parts = body.split(",").map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    channels = parts.slice(0, 3);
    alpha = parts[3];
  } else {
    // Modern syntax: `r g b` or `r g b / a`.
    const [colour, rest, extra] = body.split("/").map((part) => part.trim());
    if (extra !== undefined || colour === undefined) return null;
    channels = colour.split(/\s+/);
    if (channels.length !== 3) return null;
    alpha = rest;
    if (alpha === "") return null;
  }
  const rgb: number[] = [];
  for (const channel of channels) {
    const parsed = NUMBER.exec(channel);
    if (!parsed) return null;
    const amount = Number.parseFloat(channel);
    const byte = parsed[1] ? (amount * 255) / 100 : amount;
    if ((parsed[1] && amount > 100) || byte > 255) return null;
    rgb.push(Math.round(byte));
  }
  let a = 1;
  if (alpha !== undefined) {
    const parsed = NUMBER.exec(alpha);
    if (!parsed) return null;
    const amount = Number.parseFloat(alpha);
    a = parsed[1] ? amount / 100 : amount;
    if (a > 1) return null;
  }
  return describe("rgb", rgb, a);
}

function describe(source: InlineColor["source"], [r = 0, g = 0, b = 0]: number[], alpha: number): InlineColor {
  const a = Math.round(alpha * 1000) / 1000;
  const translucent = a < 1;
  const pair = (value: number) => value.toString(16).padStart(2, "0");
  const hex = `#${pair(r)}${pair(g)}${pair(b)}${translucent ? pair(Math.round(a * 255)) : ""}`;
  const rgb = translucent ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`;
  return { source, hex, rgb, translucent };
}

/** Whether any code span in the runs is a colour: such a block keeps the React renderer on iOS, which can draw the swatch. */
export function hasColorInline(tokens: readonly Token[] | undefined): boolean {
  if (!tokens) return false;
  return tokens.some((token) =>
    (token.type === "codespan" && inlineColor(token.text) !== null) ||
    ("tokens" in token && token.tokens !== undefined && hasColorInline(token.tokens)));
}
