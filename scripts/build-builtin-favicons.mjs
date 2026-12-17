#!/usr/bin/env node
/**
 * Builds `client/components/favicon-builtin-data.ts` from
 * `scripts/builtin-favicons.txt`: each listed site's favicon, taken once here
 * from Google's favicon service (or from the address the list gives for it),
 * redrawn for a circle, scaled to 32 px and reduced to a palette PNG, so the
 * plugin draws it without asking anything at run time.
 *
 * The plugin shows every favicon cropped to a circle, so each icon is redrawn
 * for it (`forCircle`): a logo on a solid square is lifted off it and set on
 * that ground (its shading kept), with room around it where the circle would
 * cut it; a logo on a
 * clear ground that the circle would cut is shrunk until all but a stray
 * corner pixel fits; any other ground (a gradient, a photo, several colours)
 * and any icon the circle already shows whole is left as it is. The icons
 * stay square: the crop draws the circle's edge.
 *
 * A maintainer tool, not part of the build: it needs the network and `sharp`,
 * which the plugin does not depend on. Install it outside the repo and point
 * SHARP_FROM at that directory:
 *
 *   npm i --prefix /tmp/favicon-tool sharp
 *   SHARP_FROM=/tmp/favicon-tool/ node scripts/build-builtin-favicons.mjs
 *
 * With `--redraw` it asks Google nothing: it redraws the icons already in the
 * generated file and keeps its sites, for a change to the drawing alone.
 * Google's answers drift over time, so a fresh fetch can swap icons. Add
 * `--refresh <domain>[,<domain>...]` to fetch those listed sites' icons anew
 * (with every site sharing their icon source) and keep the rest.
 *
 * Google keeps old icons long after a site changes its own: when it does,
 * give the site's own icon address as its source in the list (PNG, SVG or
 * ICO) and refresh the site.
 *
 * A site Google has no icon for (it answers 404 with a stock globe) is left
 * out and reported. Sites that end up with the same image share one entry.
 */
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST = path.join(root, "scripts/builtin-favicons.txt");
const OUT = path.join(root, "client/components/favicon-builtin-data.ts");
const SIZE = 32;
/** Working size: icons are judged and redrawn here, then scaled down to SIZE. */
const WORK = 128;
/** How far from the centre a logo on a disc may reach, as part of the radius. */
const ON_DISC = 0.78;
/**
 * How much of a logo the circle may cut before it is redrawn smaller: a
 * redrawn logo keeps a few edge pixels out, so a lower bar would shrink it
 * again on every redraw.
 */
const CUT = 0.02;

const require = createRequire(process.env.SHARP_FROM ? path.join(path.resolve(process.env.SHARP_FROM), "noop.js") : import.meta.url);
const sharp = require("sharp");

/** The list's sites: name, how far it reaches, and whose favicon to take. */
function parseList(text) {
  const sites = [];
  const seen = new Set();
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const [domain, ...rest] = line.split(/\s+/);
    const flag = ["*", "-"].includes(rest[0]) ? rest.shift() : "";
    const [source, extra] = rest;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new Error(`line ${index + 1}: bad domain ${domain}`);
    if (extra !== undefined || (source !== undefined && !/^([a-z0-9.-]+\.[a-z]{2,}|https:\/\/\S+)$/.test(source))) {
      throw new Error(`line ${index + 1}: expected \`<domain> [flag] [icon source]\``);
    }
    if (seen.has(domain)) throw new Error(`line ${index + 1}: ${domain} listed twice`);
    seen.add(domain);
    sites.push({ domain, flag, source: source ?? domain });
  }
  return sites;
}

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** A source's icon: Google's copy of a host's favicon, or the file at an address. */
async function fetchIcon(source) {
  const direct = source.startsWith("https://");
  const url = direct ? source
    : `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${source}`)}&size=64`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: direct ? { "user-agent": BROWSER } : {}, signal: AbortSignal.timeout(15_000) });
      // 404 carries Google's stock globe: no icon for this site.
      if (response.status === 404 && !direct) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return readable(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      if (attempt === 2) throw new Error(`${source}: ${error.message}`);
    }
  }
  return null;
}

/** The image as sharp reads it: an ICO becomes a PNG of its largest picture, an SVG is rasterised large. */
async function readable(image) {
  if (image.readUInt32LE(0) === 0x10000) return icoPicture(image);
  if (/<svg[\s>]/.test(image.subarray(0, 512).toString("latin1"))) {
    return sharp(image, { density: 72 * 8 }).resize(WORK, WORK, { fit: "contain", background: CLEAR }).png().toBuffer();
  }
  return image;
}

/** The largest picture in an ICO file, as a PNG: stored as one, or a bitmap of 1 to 32 bits. */
async function icoPicture(ico) {
  const count = ico.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < count; i += 1) {
    const at = 6 + i * 16;
    const entry = { side: ico[at] || 256, depth: ico.readUInt16LE(at + 6), size: ico.readUInt32LE(at + 8), offset: ico.readUInt32LE(at + 12) };
    if (!best || entry.side > best.side || (entry.side === best.side && entry.depth > best.depth)) best = entry;
  }
  const data = ico.subarray(best.offset, best.offset + best.size);
  if (data.readUInt32BE(0) === 0x89504e47) return Buffer.from(data);
  const header = data.readUInt32LE(0);
  const width = data.readInt32LE(4);
  const height = data.readInt32LE(8) / 2;
  const depth = data.readUInt16LE(14);
  if (![1, 4, 8, 24, 32].includes(depth)) throw new Error(`ICO with a ${depth} bit bitmap`);
  // A bitmap of 8 bits or fewer indexes a palette of BGRx colours after the header.
  const colours = depth <= 8 ? data.readUInt32LE(32) || 2 ** depth : 0;
  const pixelsAt = header + colours * 4;
  const stride = Math.ceil((width * depth) / 32) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const maskAt = pixelsAt + stride * height;
  const rgba = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y += 1) {
    // Rows run bottom to top, in BGR(A).
    const row = pixelsAt + (height - 1 - y) * stride;
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4;
      if (depth <= 8) {
        const bit = x * depth;
        const index = (data[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & (2 ** depth - 1);
        const colour = header + index * 4;
        rgba[to] = data[colour + 2];
        rgba[to + 1] = data[colour + 1];
        rgba[to + 2] = data[colour];
        rgba[to + 3] = 255;
        continue;
      }
      const from = row + (x * depth) / 8;
      rgba[to] = data[from + 2];
      rgba[to + 1] = data[from + 1];
      rgba[to + 2] = data[from];
      rgba[to + 3] = depth === 32 ? data[from + 3] : 255;
      if (depth === 32 && data[from + 3]) anyAlpha = true;
    }
  }
  if (!anyAlpha) {
    // No alpha channel in use: the AND mask marks the clear pixels.
    for (let y = 0; y < height; y += 1) {
      const row = maskAt + (height - 1 - y) * maskStride;
      for (let x = 0; x < width; x += 1) {
        rgba[(y * width + x) * 4 + 3] = (data[row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255;
      }
    }
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

const distance = (data, at, color) =>
  Math.hypot(data[at] - color[0], data[at + 1] - color[1], data[at + 2] - color[2]);

/** The median of each channel. */
function median(data, at) {
  const channel = (offset) => at.map((index) => data[index + offset]).sort((a, b) => a - b)[at.length >> 1];
  return [channel(0), channel(1), channel(2)];
}

/**
 * What the logo stands on, read near the middle half of each edge (with the
 * clear margin trimmed): a square or a rounded square fills it there, a
 * circle or a logo alone leaves it clear. `solid` carries the colour; `mixed`
 * is a gradient, a photo or several colours.
 */
function groundOf(data) {
  const edge = [];
  for (let along = WORK / 4; along < (WORK * 3) / 4; along += 1) {
    // One to two source pixels in: the outermost ones are only partly drawn.
    for (let depth = WORK / SIZE; depth < (WORK / SIZE) * 2; depth += 1) {
      for (const [x, y] of [[along, depth], [along, WORK - 1 - depth], [depth, along], [WORK - 1 - depth, along]]) {
        edge.push((y * WORK + x) * 4);
      }
    }
  }
  const opaque = edge.filter((at) => data[at + 3] > 200);
  // A squircle can leave its edges thin and still fill more than a circle (0.785) would.
  if (opaque.length < edge.length * 0.9 && coverage(data) < 0.85) return { kind: "clear" };
  const color = median(data, opaque);
  const close = opaque.filter((at) => distance(data, at, color) < 40).length;
  return close >= opaque.length * 0.85 ? { kind: "solid", color } : { kind: "mixed" };
}

/** Clears the ground: every pixel of its colour (or clear) reachable from the edge. */
function liftLogo(data, color) {
  const out = Buffer.from(data);
  const seen = new Uint8Array(WORK * WORK);
  const band = (WORK / SIZE) * 2;
  // The square's own rim is ground too: its outermost pixels are only partly drawn.
  const rim = (pixel) => {
    const x = pixel % WORK;
    const y = Math.floor(pixel / WORK);
    return Math.min(x, y, WORK - 1 - x, WORK - 1 - y) < band && out[pixel * 4 + 3] < 230;
  };
  const ground = (pixel) => out[pixel * 4 + 3] < 40 || distance(out, pixel * 4, color) < 48 || rim(pixel);
  const stack = [];
  for (let i = 0; i < WORK; i += 1) stack.push(i, (WORK - 1) * WORK + i, i * WORK, i * WORK + WORK - 1);
  while (stack.length) {
    const pixel = stack.pop();
    if (seen[pixel] || !ground(pixel)) continue;
    seen[pixel] = 1;
    out[pixel * 4 + 3] = 0;
    const x = pixel % WORK;
    if (x > 0) stack.push(pixel - 1);
    if (x < WORK - 1) stack.push(pixel + 1);
    if (pixel >= WORK) stack.push(pixel - WORK);
    if (pixel < WORK * (WORK - 1)) stack.push(pixel + WORK);
  }
  return out;
}

/**
 * The ground alone: the square with the logo taken out and its place, and any
 * clear corner, filled from the ground around it, so a shaded ground keeps
 * its shading under a logo set smaller.
 */
function groundOnly(square, logo) {
  const out = Buffer.from(square);
  const known = new Uint8Array(WORK * WORK);
  let open = 0;
  for (let pixel = 0; pixel < WORK * WORK; pixel += 1) {
    known[pixel] = logo[pixel * 4 + 3] === 0 && square[pixel * 4 + 3] >= 200 ? 1 : 0;
    if (known[pixel]) out[pixel * 4 + 3] = 255;
    else open += 1;
  }
  while (open > 0) {
    const filled = [];
    for (let pixel = 0; pixel < WORK * WORK; pixel += 1) {
      if (known[pixel]) continue;
      const x = pixel % WORK;
      const y = Math.floor(pixel / WORK);
      const sum = [0, 0, 0];
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= WORK || ny >= WORK || !known[ny * WORK + nx]) continue;
          for (let c = 0; c < 3; c += 1) sum[c] += out[(ny * WORK + nx) * 4 + c];
          count += 1;
        }
      }
      if (count) filled.push([pixel, sum.map((value) => Math.round(value / count))]);
    }
    if (!filled.length) break;
    for (const [pixel, color] of filled) {
      out.set([...color, 255], pixel * 4);
      known[pixel] = 1;
    }
    open -= filled.length;
  }
  return out;
}

/** Opaque pixels, as a part of the square. */
function coverage(data) {
  let count = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] >= 40) count += 1;
  return count / (WORK * WORK);
}

/** How much of the drawing falls outside the circle, as a part of all of it. */
function outside(data) {
  let all = 0;
  let out = 0;
  for (let y = 0; y < WORK; y += 1) {
    for (let x = 0; x < WORK; x += 1) {
      const alpha = data[(y * WORK + x) * 4 + 3];
      all += alpha;
      if (Math.hypot(x + 0.5 - WORK / 2, y + 0.5 - WORK / 2) > WORK / 2) out += alpha;
    }
  }
  return all ? out / all : 0;
}

/**
 * The largest scale (at most 1) at which no more than `spare` of the drawing
 * falls outside a circle of `radius`: a stray corner pixel may go, so a logo
 * keeps its size.
 */
function fitScale(data, radius, spare) {
  const reaches = [];
  let all = 0;
  for (let y = 0; y < WORK; y += 1) {
    for (let x = 0; x < WORK; x += 1) {
      const alpha = data[(y * WORK + x) * 4 + 3];
      if (!alpha) continue;
      all += alpha;
      reaches.push([Math.hypot(x + 0.5 - WORK / 2, y + 0.5 - WORK / 2) + 0.7, alpha]);
    }
  }
  reaches.sort((a, b) => b[0] - a[0]);
  let cut = 0;
  for (const [far, alpha] of reaches) {
    cut += alpha;
    if (cut > all * spare) return Math.min(1, radius / far);
  }
  return 1;
}

/** The logo scaled about the centre by `scale` (at most 1), on a clear WORK square. */
async function scaled(data, scale) {
  const raw = { raw: { width: WORK, height: WORK, channels: 4 } };
  if (scale >= 1) return sharp(data, raw).png().toBuffer();
  const side = Math.max(1, Math.round(WORK * scale));
  const logo = await sharp(data, raw).resize(side, side, { kernel: "lanczos3" }).png().toBuffer();
  const at = Math.round((WORK - side) / 2);
  return sharp({ create: { width: WORK, height: WORK, channels: 4, background: CLEAR } })
    .composite([{ input: logo, left: at, top: at }]).png().toBuffer();
}

/** RGBA pixels at WORK px; `trimmed` first cuts the clear margin around the drawing. */
async function pixels(image, trimmed) {
  let source = sharp(image).ensureAlpha();
  if (trimmed) {
    const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let [left, top, right, bottom] = [info.width, info.height, -1, -1];
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        if (data[(y * info.width + x) * 4 + 3] < 40) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    if (right >= left) {
      const crop = await sharp(image).ensureAlpha()
        .extract({ left, top, width: right - left + 1, height: bottom - top + 1 }).png().toBuffer();
      source = sharp(crop);
    }
  }
  const { data } = await source
    .resize(WORK, WORK, { fit: "contain", background: CLEAR, kernel: "lanczos3" })
    .raw().toBuffer({ resolveWithObject: true });
  return data;
}

/** Whether the drawing covers the whole circle, as a disc or a square does. */
function fillsCircle(data) {
  let inside = 0;
  let drawn = 0;
  for (let y = 0; y < WORK; y += 1) {
    for (let x = 0; x < WORK; x += 1) {
      if (Math.hypot(x + 0.5 - WORK / 2, y + 0.5 - WORK / 2) > WORK / 2 - WORK / SIZE) continue;
      inside += 1;
      if (data[(y * WORK + x) * 4 + 3] > 200) drawn += 1;
    }
  }
  return drawn >= inside * 0.99;
}

/**
 * The icon redrawn for the circle the plugin crops every favicon to, at WORK
 * px, or null when that circle already shows all of it. The corners of the
 * square fall outside the circle and are never seen.
 */
async function forCircle(image) {
  const radius = WORK / 2;
  // A square ground is judged without the clear margin some icons keep around it.
  const square = await pixels(image, true);
  const ground = groundOf(square);
  const logo = ground.kind === "solid" ? liftLogo(square, ground.color) : null;
  // A logo the colour of its own edge is taken for ground: keep it whole.
  const lifted = logo !== null && coverage(logo) > 0.015 && coverage(square) - coverage(logo) > 0.25;
  const data = await pixels(image, false);
  if (lifted) {
    const fit = outside(logo) > CUT ? fitScale(logo, radius * ON_DISC, 0.004) : 1;
    // Already a full disc of its ground with the logo inside: nothing to do.
    if (fit === 1 && fillsCircle(data)) return null;
    return sharp(groundOnly(square, logo), { raw: { width: WORK, height: WORK, channels: 4 } })
      .composite([{ input: await scaled(logo, fit) }]).png().toBuffer();
  }
  if (ground.kind !== "clear" || outside(data) <= CUT) return null;
  // Half an output pixel of room, so the edge barely shaves the logo.
  return scaled(data, fitScale(data, radius - WORK / SIZE / 2, 0.004));
}

/** A palette PNG when that is smaller. */
async function encode(square) {
  const palette = await sharp(square).png({ palette: true, quality: 60, colours: 64, effort: 10, compressionLevel: 9 }).toBuffer();
  const full = await sharp(square).png({ compressionLevel: 9, effort: 10 }).toBuffer();
  return palette.length < full.length ? palette : full;
}

/**
 * A square icon of at most 32 px, drawn for the circle. With `keep`, one the
 * circle leaves whole is returned as it came, byte for byte.
 */
async function shrink(image, keep) {
  const drawn = await forCircle(image);
  if (!drawn && keep) return image;
  const square = drawn
    ? await sharp(drawn).resize(SIZE, SIZE, { kernel: "lanczos3" }).toBuffer()
    : await sharp(image).resize(SIZE, SIZE, { fit: "contain", withoutEnlargement: true, background: CLEAR }).toBuffer();
  return encode(square);
}

async function pool(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

const missing = [];
const sites = parseList(await readFile(LIST, "utf8"));
const ruleOf = (site) => `${site.flag === "*" ? "*." : site.flag === "-" ? "=" : ""}${site.domain}`;
const refreshAt = process.argv.indexOf("--refresh");
const refresh = new Set(refreshAt === -1 ? [] : (process.argv[refreshAt + 1] ?? "").split(",").filter(Boolean));
for (const domain of refresh) {
  if (!sites.some((site) => site.domain === domain)) throw new Error(`--refresh: ${domain} is not in the list`);
}

/** Each source's icon, fetched and drawn for the circle. */
async function fetchAll(sources) {
  const images = new Map();
  await pool(sources, 8, async (source) => {
    const raw = await fetchIcon(source);
    if (!raw) {
      missing.push(source);
      return;
    }
    images.set(source, (await shrink(raw, false)).toString("base64"));
  });
  return images;
}

/** `[rule, icon]` for every site that has one. */
let entries;
if (process.argv.includes("--redraw")) {
  const shipped = await readFile(OUT, "utf8");
  const old = [...shipped.matchAll(/^ {2}"([A-Za-z0-9+/=]+)",$/gm)].map((match) => match[1]);
  const redrawn = await pool(old, 8, async (data) => (await shrink(Buffer.from(data, "base64"), true)).toString("base64"));
  const kept = new Map(/BUILTIN_FAVICON_SITES = "([^"]*)"/.exec(shipped)[1].split(" ").map((entry) => {
    const colon = entry.lastIndexOf(":");
    return [entry.slice(0, colon), redrawn[Number(entry.slice(colon + 1))]];
  }));
  const fresh = new Set(sites.filter((site) => refresh.has(site.domain)).map((site) => site.source));
  const images = await fetchAll([...fresh]);
  entries = sites.map((site) => [ruleOf(site), fresh.has(site.source) ? images.get(site.source) : kept.get(ruleOf(site))]);
} else {
  const images = await fetchAll([...new Set(sites.map((site) => site.source))]);
  entries = sites.map((site) => [ruleOf(site), images.get(site.source)]);
}

const icons = [];
const rules = [];
const iconIndex = new Map();
for (const [rule, data] of entries) {
  if (!data) continue;
  let index = iconIndex.get(data);
  if (index === undefined) {
    index = icons.length;
    icons.push(data);
    iconIndex.set(data, index);
  }
  rules.push(`${rule}:${index}`);
}

const bytes = icons.reduce((sum, data) => sum + data.length, 0);
const out = `// Generated by scripts/build-builtin-favicons.mjs from scripts/builtin-favicons.txt. Do not edit.
// ${rules.length} sites, ${icons.length} icons (${Math.round(bytes / 1024)} KB of base64 PNG).

/** Each icon: a PNG of at most ${SIZE} px, base64, drawn to be shown cropped to a circle. */
export const BUILTIN_FAVICON_ICONS: readonly string[] = [
${icons.map((data) => `  "${data}",`).join("\n")}
];

/**
 * \`<rule>:<icon>\` separated by spaces. A rule is a domain (it, \`www.\` and
 * \`m.\` before it), \`*.domain\` (it and every name under it) or \`=host\`
 * (that name only).
 */
export const BUILTIN_FAVICON_SITES = "${rules.join(" ")}";
`;
await writeFile(OUT, out);
console.log(`${rules.length} sites, ${icons.length} icons, ${Math.round(bytes / 1024)} KB base64`);
if (missing.length) console.log(`no icon from Google: ${missing.sort().join(", ")}`);
