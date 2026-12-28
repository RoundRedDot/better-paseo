import type { ReleaseDetails } from "../shared/update-check";
import { resolveReleaseContentLanguage, type SupportedLocale } from "../shared/i18n";

/** Group titles already published as plain labels. A `# ` prefix marks any later title. */
const RELEASE_NOTE_GROUP_TITLES = new Set(["时间线", "Timeline", "任务面板", "Task panel"]);

/** A version's notes are one flat list. These lines are group titles; every other line is a bullet. */
export function releaseNoteLine(item: string): { kind: "heading" | "bullet"; text: string } {
  const title = /^#\s+(\S.*)$/.exec(item.trim())?.[1]?.trim();
  if (title) return { kind: "heading", text: title };
  const text = item.trim();
  if (RELEASE_NOTE_GROUP_TITLES.has(text)) return { kind: "heading", text };
  return { kind: "bullet", text: item };
}

/** Plain release-note text as literal Markdown: every ASCII punctuation mark escaped. */
function literal(text: string): string {
  return text.trim().replace(/[!-/:-@[-`{-~]/g, (mark) => `\\${mark}`);
}

export interface ReleaseNotes {
  version: string;
  details?: ReleaseDetails;
  zh: string[];
  en: string[];
  /** The release body in Markdown, per language. Older snapshots carry only the plain lines. */
  markdown?: { zh: string; en: string };
}

/**
 * One version's notes as Markdown under a `## <version>` heading. The
 * published Markdown is used as written; a snapshot without it turns its
 * plain lines into a bullet list with `###` group titles.
 */
export function releaseNotesMarkdown(release: ReleaseNotes, language: SupportedLocale): string {
  return `## ${release.version}\n\n${releaseNotesBody(release, language)}`;
}

export function releaseNotesBody(release: ReleaseNotes, language: SupportedLocale): string {
  const contentLang = resolveReleaseContentLanguage(language);
  const body = release.markdown?.[contentLang]?.trim();
  if (body) return body;
  const blocks: string[] = [];
  let list: string[] = [];
  for (const item of release[contentLang]) {
    const line = releaseNoteLine(item);
    if (line.kind === "bullet") {
      list.push(`- ${literal(line.text)}`);
      continue;
    }
    if (list.length > 0) blocks.push(list.join("\n"));
    list = [];
    blocks.push(`### ${literal(line.text)}`);
  }
  if (list.length > 0) blocks.push(list.join("\n"));
  return blocks.join("\n\n");
}
