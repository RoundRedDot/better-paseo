/**
 * General → Agent steps, one tap from the chat: a composer pill that shows
 * the current level and switches it, and `/bp-timeline` as the fallback.
 *
 * Paseo 0.20 mounts the pill for each visible chat. Older clients only accept
 * per-agent buttons: web seeds them from a one-shot list of recent agents,
 * and timeline rows or the slash command request the rest on demand (#94).
 * The level is the shared preference, so every pill, the settings page and
 * the other clients follow one switch; the transformers re-register on it
 * (`followPreference`).
 */
import { createElement, useEffect, useSyncExternalStore, type ComponentType, type FunctionComponent } from "react";
import { Platform } from "react-native";
import type { PaseoApi, PaseoAgentListOptions } from "@getpaseo/client";
import type {
  PluginButton,
  PluginButtonRegistration,
  PluginClientContext,
  PluginClientSlashCommandContribution,
  PluginPopoverProps,
} from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";
import { followPreference } from "./state/follow-preference";
import {
  getEnhancerPreferences,
  subscribeEnhancerPreferences,
  updateEnhancerPreferences,
  type EnhancerPreferences,
  type TimelineLevel,
} from "./preferences";
import { TimelineLevelMenu } from "./timeline-level-menu";
import { SETTINGS_SCREEN_ID, setSettingsTab } from "./settings-tab";
import { resolveLanguage, type SettingsLanguage } from "./i18n/settings-strings";

export const TIMELINE_LEVELS: readonly TimelineLevel[] = ["simple", "standard", "detailed"];

const STRINGS: Readonly<Record<SettingsLanguage, { title: string; settings: string; chat: string; levels: Record<TimelineLevel, string>; descriptions: Record<TimelineLevel, string>; command: string; hint: string; switched: string }>> = {
  en: {
    title: "Agent steps",
    settings: "Chat settings",
    chat: "Enhance conversation timeline",
    levels: { simple: "Simple", standard: "Standard", detailed: "Detailed" },
    descriptions: { simple: "Conversation and results", standard: "Summarize work and file changes", detailed: "Every step" },
    command: "Switch how many agent steps the chat shows",
    hint: "1 simple | 2 standard | 3 detailed",
    switched: "Agent steps: {level}",
  },
  zh: {
    title: "工作过程",
    settings: "聊天设置",
    chat: "优化对话时间线",
    levels: { simple: "简洁", standard: "标准", detailed: "详细" },
    descriptions: { simple: "只看对话和结果", standard: "汇总工作过程与文件改动", detailed: "显示每一步" },
    command: "切换对话里显示多少工作过程",
    hint: "1 简洁 | 2 标准 | 3 详细",
    switched: "工作过程：{level}",
  },
};

const PILL_ID = "better-paseo-timeline-level";

export function timelineLevelStrings(preferences: EnhancerPreferences) {
  // A partial record from the daemon can leave the language unset.
  return STRINGS[resolveLanguage(preferences.language)] ?? STRINGS.en;
}

export function nextTimelineLevel(level: TimelineLevel): TimelineLevel {
  return level === "simple" ? "standard" : level === "standard" ? "detailed" : "simple";
}

/**
 * A `/bp-timeline` argument: empty cycles, 1, 2 or 3 picks a level (the menu's
 * order), as does a level name in either language; anything else is null.
 */
export function parseTimelineLevelArgument(args: string, current: TimelineLevel): TimelineLevel | null {
  const word = args.trim().toLowerCase();
  if (!word) return nextTimelineLevel(current);
  const match = TIMELINE_LEVELS.find((level, index) => word === String(index + 1) || level === word || STRINGS.zh.levels[level] === word || STRINGS.en.levels[level].toLowerCase() === word);
  return match ?? null;
}

// The slash command borrows the host toast from the pill (a timeline row on older clients).
let levelToast: ui.ToastApi | null = null;

function useLevelToast() {
  const toast = ui.useToast();
  useEffect(() => {
    levelToast = toast;
  }, [toast]);
}

/** Sets the level and says so: the rows on screen may not change, so the toast is the confirmation. */
function switchLevel(level: TimelineLevel): void {
  if (getEnhancerPreferences().timelineLevel !== level) updateEnhancerPreferences({ timelineLevel: level });
  const text = timelineLevelStrings(getEnhancerPreferences());
  levelToast?.show(text.switched.replace("{level}", text.levels[level]));
}

/** Each level has an icon that reflects its content. */
export const TIMELINE_LEVEL_ICONS: Readonly<Record<TimelineLevel, string>> = {
  simple: "MessageSquareText",
  standard: "FileText",
  detailed: "ListChecks",
};

/** The pill as the preferences have it now; a complete button, so `update` replaces the menu too. */
export function timelineLevelButton(preferences: EnhancerPreferences, openSettings: () => void): PluginButton {
  const text = timelineLevelStrings(preferences);
  return {
    title: text.title,
    label: text.levels[preferences.timelineLevel],
    icon: "ListCollapse",
    visible: true,
    behavior: { kind: "popover", Content: (props) => createElement(TimelineLevelMenu, { ...props, select: switchLevel, openSettings }) },
  };
}

/** What the pill shows; a change in anything else leaves the pills alone. */
function buttonKey(preferences: EnhancerPreferences): string {
  return `${preferences.timelineLevel}|${resolveLanguage(preferences.language)}`;
}

export interface TimelineLevelControl {
  /** Adds the agent's pill once. Repeated calls cost a map lookup. */
  request(agentId: string, workspaceId: string): void;
  remove(): void;
}

export function createTimelineLevelControl(client: Pick<PluginClientContext, "addComposerPill" | "openSettings">): TimelineLevelControl {
  const openSettings = () => { setSettingsTab("display"); client.openSettings(SETTINGS_SCREEN_ID); };
  const pills = new Map<string, PluginButtonRegistration>();
  let removed = false;
  let key = buttonKey(getEnhancerPreferences());

  const unsubscribe = subscribeEnhancerPreferences(() => {
    const preferences = getEnhancerPreferences();
    const next = buttonKey(preferences);
    if (next === key) return;
    key = next;
    const button = timelineLevelButton(preferences, openSettings);
    pills.forEach((pill) => pill.update(button));
  });

  return {
    request(agentId, workspaceId) {
      if (removed || pills.has(agentId)) return;
      pills.set(agentId, client.addComposerPill({ id: PILL_ID, workspaceId, agentId, button: timelineLevelButton(getEnhancerPreferences(), openSettings) }));
    },
    remove() {
      removed = true;
      unsubscribe();
      pills.forEach((pill) => pill.remove());
      pills.clear();
    },
  };
}

let legacyControl: TimelineLevelControl | null = null;

export function timelineLevelSlashCommand(control?: TimelineLevelControl): PluginClientSlashCommandContribution {
  const text = timelineLevelStrings(getEnhancerPreferences());
  return {
    name: "bp-timeline",
    description: text.command,
    argumentHint: text.hint,
    context: "agent",
    onSubmit(context) {
      const level = parseTimelineLevelArgument(context.args, getEnhancerPreferences().timelineLevel);
      control?.request(context.agent.id, context.agent.workspaceId);
      if (!level) {
        levelToast?.error(`/bp-timeline ${timelineLevelStrings(getEnhancerPreferences()).hint}`);
        return;
      }
      switchLevel(level);
    },
  };
}

/** How many of the most recently updated agents get a pill up front. */
export const AGENT_PILL_PAGE = 50;

const AGENT_PILL_LIST: PaseoAgentListOptions = {
  filter: { includeBackground: true },
  sort: [{ key: "updated_at", direction: "desc" }],
  page: { limit: AGENT_PILL_PAGE },
};

/** What `paseo.agents.list` throws on a host without background workspaces. */
const BACKGROUND_WORKSPACES_GATE = "Update the host to use background workspaces.";

type ListedAgent = { id: string; workspaceId?: string | null };

/**
 * Gives the daemon's recent agents their pills before their chats open.
 *
 * Uses a one-shot list instead of a persistent subscription so idle clients
 * do not receive a duplicate `agent_update` copy for every agent change on
 * the host (#94). New or older agents still receive their pill from the
 * first timeline row this plugin draws (`legacyPillRequest`) or from
 * `/bp-timeline`. A failed list leaves those paths to ask. Returns the cleanup.
 */
export function watchAgentPills(paseo: Pick<PaseoApi, "agents"> | undefined, control: TimelineLevelControl): () => void {
  if (typeof paseo?.agents?.list !== "function") return () => {};
  let stopped = false;
  const take = (agent: ListedAgent) => {
    if (!stopped && agent.workspaceId) control.request(agent.id, agent.workspaceId);
  };
  const seed = async (options: PaseoAgentListOptions) => {
    const { subscribe: _subscribe, ...query } = options;
    const result = await paseo.agents.list(query);
    if (stopped) return;
    for (const entry of result.entries) take(entry.agent);
  };
  const failed = (caught: unknown) => {
    if (!stopped) console.warn("[better-paseo] agent steps pills wait for timeline rows", caught);
  };
  seed(AGENT_PILL_LIST).catch((caught: unknown) => {
    if (stopped) return;
    if ((caught instanceof Error ? caught.message : String(caught)) !== BACKGROUND_WORKSPACES_GATE) return failed(caught);
    // An older host: the same list without background workspaces.
    return seed({ ...AGENT_PILL_LIST, filter: {} }).catch(failed);
  });
  return () => {
    stopped = true;
  };
}

// These parts of the Paseo 0.20 API are missing from the build SDK.
interface PillItem {
  id: string;
  title: string;
  Component: FunctionComponent<{ openPopover(Content: FunctionComponent<PluginPopoverProps>): void }>;
}

type HostPill = ComponentType<{ title: string; label: string; icon: string; onPress(): void }>;

const currentLevel = () => getEnhancerPreferences().timelineLevel;

/** Installs the pills and `/bp-timeline`. Returns the cleanup. */
export function installTimelineLevelControl(
  client: Pick<PluginClientContext, "addComposerPill" | "addSlashCommand" | "openSettings"> & {
    paseo?: Pick<PaseoApi, "agents">;
    addComposerPillItem?(item: PillItem): () => void;
  },
  options?: { preloadPills?: boolean },
): () => void {
  const ComposerPill = "ComposerPill" in ui ? (ui as typeof ui & { ComposerPill: HostPill }).ComposerPill : undefined;
  if (client.addComposerPillItem && ComposerPill) {
    const addItem = client.addComposerPillItem.bind(client);
    const openSettings = () => { setSettingsTab("display"); client.openSettings(SETTINGS_SCREEN_ID); };
    const Menu = (props: PluginPopoverProps) => createElement(TimelineLevelMenu, { ...props, select: switchLevel, openSettings });
    // The compact sheet uses the registered title, even when the pill label changes.
    const removeItem = followPreference((prefs) => resolveLanguage(prefs.language), () => {
      const text = timelineLevelStrings(getEnhancerPreferences());
      return addItem({
        id: PILL_ID,
        title: text.title,
        Component({ openPopover }) {
          useLevelToast();
          const level = useSyncExternalStore(subscribeEnhancerPreferences, currentLevel, currentLevel);
          return createElement(ComposerPill, { title: text.title, label: text.levels[level], icon: "ListCollapse", onPress: () => openPopover(Menu) });
        },
      });
    });
    const removeCommand = client.addSlashCommand(timelineLevelSlashCommand());
    return () => { removeCommand(); removeItem(); };
  }

  const control = createTimelineLevelControl(client);
  legacyControl = control;
  const removeCommand = client.addSlashCommand(timelineLevelSlashCommand(control));
  // Native clients rely on timeline rows / `/bp-timeline` to add pills lazily
  // instead of issuing a 50-agent list fetch on connect (#94).
  const preload = options?.preloadPills ?? Platform.OS === "web";
  const stopWatching = preload ? watchAgentPills(client.paseo, control) : () => {};
  return () => {
    stopWatching();
    removeCommand();
    control.remove();
    if (legacyControl === control) legacyControl = null;
  };
}

/** Keep per-row agent subscriptions out of clients that mount their own pills. */
export function legacyPillRequest(agentId: string) {
  return legacyControl && createElement(LegacyPillRequest, { agentId, control: legacyControl });
}

function LegacyPillRequest({ agentId, control }: { agentId: string; control: TimelineLevelControl }) {
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);
  useLevelToast();
  useEffect(() => {
    if (workspaceId) control.request(agentId, workspaceId);
  }, [control, agentId, workspaceId]);
  return null;
}

/** Tests: the toast a command would use. */
export function setTimelineLevelToast(toast: ui.ToastApi | null): void {
  levelToast = toast;
}
