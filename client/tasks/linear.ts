import { LINEAR_SLUG, linearSettingsSchema, type TasksSettings } from "../../shared/tasks-settings";
import type { TaskHost, TaskLocation } from "./model";

type Issue = { organization: string; id: string };

// Match the raw path before URL parsing can normalize credentials, ports, dot
// segments or escapes. Never forward a title, query, fragment or the input URL.
const issuePath = /^https:\/\/linear\.app\/([a-zA-Z0-9-]{1,63})\/issue\/([a-zA-Z][a-zA-Z0-9]{0,9}-[1-9][0-9]{0,9})(?:\/([^/?#\s\\]+))?\/?(?:[?#][^\s\\]*)?$/;

function validTitle(segment: string): boolean {
  try {
    const title = decodeURIComponent(segment);
    return title !== "." && title !== ".." && !/[/\\%?#\x00-\x1f\x7f]/.test(title);
  } catch {
    return false;
  }
}

export function workspaceLinearIssues(raw: unknown): TaskLocation["linearIssues"] {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 32) return null;
  if (!raw.length) return undefined;
  let issue: Issue | undefined;
  for (const item of raw) {
    const url = typeof item === "string" ? item : item?.url;
    if (typeof url !== "string" || url.length > 2048) return null;
    const match = issuePath.exec(url);
    if (!match || !LINEAR_SLUG.test(match[1]!) || (match[3] && !validTitle(match[3]))) return null;
    const organization = match[1]!.toLowerCase();
    const id = match[2]!.toUpperCase();
    if (issue && (issue.id !== id || issue.organization !== organization)) return null;
    issue = { organization, id };
  }
  return issue ? [issue] : null;
}

export function linearConfig(hostId: string, settings: TasksSettings["linear"]) {
  const parsed = linearSettingsSchema.safeParse(settings);
  if (!hostId || !parsed.success || !parsed.data.enabled) return undefined;
  const { organization, teamKeys } = parsed.data;
  return { hostId, organization, teams: new Set(teamKeys ? teamKeys.split(", ") : []) };
}

type Source = Pick<TaskLocation, "branch" | "linearIssues"> & { pullRequest?: { title: string } | null };

function inferredIssue(source: Source, teams: Set<string>): string | null {
  let id: string | null = null;
  let eligible = false;
  // A loosely delimited key can rule out a competing link, not create one.
  // Leave the trailing delimiter for the next match (e.g. ENG-7-UI-2).
  const key = /(^|[^a-zA-Z0-9])([a-zA-Z][a-zA-Z0-9]{0,9})-([1-9][0-9]{0,9})(?=([^a-zA-Z0-9]|$))/g;
  for (const [text, branch] of [[source.branch, true], [source.pullRequest?.title, false]] as const) {
    if (!text) continue;
    if (text.length > 1024 || /:\/\/|linear\.app\//i.test(text)) return null;
    for (const [, before, prefix, number, after] of text.matchAll(key)) {
      const team = prefix!.toUpperCase();
      if (!teams.has(team)) continue;
      const candidate = `${team}-${number}`;
      if (id && id !== candidate) return null;
      id = candidate;
      // Branches are often lowercased. Prose needs an uppercase, standalone key.
      eligible ||= branch
        ? (!before || /[/_-]/.test(before)) && (!after || /[/_-]/.test(after))
        : prefix === team && (!before || /[\s([]/.test(before)) && (!after || /[\s)\]:,]/.test(after));
    }
  }
  return eligible ? id : null;
}

export function linearBadge(
  source: Source, host: Pick<TaskHost, "id" | "local"> | undefined,
  hostId: string | undefined, config: ReturnType<typeof linearConfig>,
) {
  if (!config || config.hostId !== hostId || (host && (!host.local || host.id !== hostId))) return null;
  const { organization, teams } = config;
  if (source.linearIssues !== undefined) {
    const issue = source.linearIssues?.[0];
    if (!issue || source.linearIssues?.length !== 1 || (organization && organization !== issue.organization)) return null;
    if (teams.size && !teams.has(issue.id.split("-")[0]!)) return null;
    return { id: issue.id, url: `https://linear.app/${issue.organization}/issue/${issue.id}` };
  }
  // An unfiltered branch can just as easily name node-20 or utf-8.
  if (!organization || !teams.size) return null;
  const id = inferredIssue(source, teams);
  return id ? { id, url: `https://linear.app/${organization}/issue/${id}` } : null;
}
