import { BUILTIN_FAVICON_ICONS, BUILTIN_FAVICON_SITES } from "./favicon-builtin-data";

/**
 * Favicons that ship with the plugin (`scripts/builtin-favicons.txt`): the
 * most visited sites, coding and agent sites, and sites whose
 * `/favicon.ico` is not an image. A link to one draws its icon at once and
 * asks the site nothing.
 */

let exact: Map<string, number> | null = null;
let under: Map<string, number> | null = null;
const uris = new Map<number, string>();

/** Reads the generated rules on first use. */
function rules(): { exact: Map<string, number>; under: Map<string, number> } {
  if (!exact || !under) {
    exact = new Map();
    under = new Map();
    for (const entry of BUILTIN_FAVICON_SITES.split(" ")) {
      const colon = entry.lastIndexOf(":");
      const rule = entry.slice(0, colon);
      const icon = Number(entry.slice(colon + 1));
      if (rule.startsWith("*.")) under.set(rule.slice(2), icon);
      else if (rule.startsWith("=")) exact.set(rule.slice(1), icon);
      else for (const name of [rule, `www.${rule}`, `m.${rule}`]) exact.set(name, icon);
    }
  }
  return { exact, under };
}

/** The host of a site key: an origin (`https://www.example.com:8443`) or a bare host. */
function siteHost(site: string): string {
  const start = site.indexOf("://");
  const rest = start === -1 ? site : site.slice(start + 3);
  const end = rest.search(/[:/]/);
  return (end === -1 ? rest : rest.slice(0, end)).toLowerCase();
}

/** Answers by site key: every render of a link asks, so a site is matched once. */
const bySite = new Map<string, string | null>();
const MAX_SITES = 1024;

/** The shipped favicon for a site (an origin or a host) as a data URI, or null when none ships. */
export function builtinFavicon(site: string): string | null {
  const known = bySite.get(site);
  if (known !== undefined) return known;
  const found = match(site);
  if (bySite.size >= MAX_SITES) bySite.clear();
  bySite.set(site, found);
  return found;
}

function match(site: string): string | null {
  const host = siteHost(site);
  if (!host) return null;
  const { exact: names, under: domains } = rules();
  let icon = names.get(host);
  // The closest listed domain above the host: `docs.github.com` → `github.com`.
  for (let dot = -1; icon === undefined; ) {
    const domain = host.slice(dot + 1);
    icon = domains.get(domain);
    dot = host.indexOf(".", dot + 1);
    if (dot === -1) break;
  }
  if (icon === undefined) return null;
  let uri = uris.get(icon);
  if (uri === undefined) {
    uri = `data:image/png;base64,${BUILTIN_FAVICON_ICONS[icon]}`;
    uris.set(icon, uri);
  }
  return uri;
}
