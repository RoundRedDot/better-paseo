import { createElement, useEffect, useSyncExternalStore } from "react";
import type { PluginClientContext, PluginClientSlashCommandContribution, PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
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
import { createLocaleRecord } from "./i18n/overlay";

export const TIMELINE_LEVELS: readonly TimelineLevel[] = ["simple", "standard", "detailed"];

type TimelineLevelStrings = { title: string; settings: string; chat: string; levels: Record<TimelineLevel, string>; descriptions: Record<TimelineLevel, string>; command: string; hint: string; switched: string };
const EN_STRINGS: TimelineLevelStrings = {
  title: "Agent steps",
  settings: "Chat settings",
  chat: "Enhance conversation timeline",
  levels: { simple: "Simple", standard: "Standard", detailed: "Detailed" },
  descriptions: { simple: "Conversation and results", standard: "Summarize work and file changes", detailed: "Every step" },
  command: "Switch how many agent steps the chat shows",
  hint: "1 simple | 2 standard | 3 detailed",
  switched: "Agent steps: {level}",
};
const ZH_STRINGS: TimelineLevelStrings = {
  title: "工作过程",
  settings: "聊天设置",
  chat: "优化对话时间线",
  levels: { simple: "简洁", standard: "标准", detailed: "详细" },
  descriptions: { simple: "只看对话和结果", standard: "汇总工作过程与文件改动", detailed: "显示每一步" },
  command: "切换对话里显示多少工作过程",
  hint: "1 简洁 | 2 标准 | 3 详细",
  switched: "工作过程：{level}",
};
const STRINGS: Readonly<Record<SettingsLanguage, TimelineLevelStrings>> = createLocaleRecord("timelineLevel", EN_STRINGS, ZH_STRINGS);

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

// The slash command borrows the host toast from the pill.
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

export function timelineLevelSlashCommand(): PluginClientSlashCommandContribution {
  const text = timelineLevelStrings(getEnhancerPreferences());
  return {
    name: "bp-timeline",
    description: text.command,
    argumentHint: text.hint,
    context: "agent",
    onSubmit(context) {
      const level = parseTimelineLevelArgument(context.args, getEnhancerPreferences().timelineLevel);
      if (!level) {
        levelToast?.error(`/bp-timeline ${timelineLevelStrings(getEnhancerPreferences()).hint}`);
        return;
      }
      switchLevel(level);
    },
  };
}

const currentLevel = () => getEnhancerPreferences().timelineLevel;

/** Installs the pills and `/bp-timeline`. Returns the cleanup. */
export function installTimelineLevelControl(
  client: Pick<PluginClientContext, "addComposerPillItem" | "addSlashCommand" | "openSettings">,
): () => void {
  const openSettings = () => { setSettingsTab("display"); client.openSettings(SETTINGS_SCREEN_ID); };
  const Menu = (props: PluginComposerPillPopoverProps) => createElement(TimelineLevelMenu, { ...props, select: switchLevel, openSettings });
  // The compact sheet uses the registered title, even when the pill label changes.
  const removeItem = followPreference((prefs) => resolveLanguage(prefs.language), () => {
    const text = timelineLevelStrings(getEnhancerPreferences());
    return client.addComposerPillItem({
      id: PILL_ID,
      title: text.title,
      Component({ openPopover }) {
        useLevelToast();
        const level = useSyncExternalStore(subscribeEnhancerPreferences, currentLevel, currentLevel);
        return createElement(ui.ComposerPill, { title: text.title, label: text.levels[level], icon: "ListCollapse", onPress: () => openPopover(Menu) });
      },
    });
  });
  const removeCommand = client.addSlashCommand(timelineLevelSlashCommand());
  return () => { removeCommand(); removeItem(); };
}

export function setTimelineLevelToast(toast: ui.ToastApi | null): void {
  levelToast = toast;
}
