import { canRename, cardPermissions } from "../actions/card-actions";
import { pluginRoot } from "../../components/focus-ring";
import { SHEET_SURFACE_INSET, SHEET_SURFACE_PADDING } from "../../ui/tokens/sheet";
import React, { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, Modal, copyText, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { MENU, type MenuItem, type MenuSection } from "../../ui/menu/cascade-menu";
import { MENU_FOCUS, menuKeyReducer, selectableItems } from "../../ui/menu/menu-model";
import { TaskText as Text, TasksTypography, HOST_FONT as F, HOST_LINE, useTasksFontScale, taskControlHeight } from "../typography";
import { getEnhancerPreferences } from "../../preferences";
import { copiedToast, toolbarLabel } from "../../i18n/toolbar-strings";
import { COPY_FAILED_MESSAGE } from "../../ui/copy-controller";
import type { TaskCard, TaskChild } from "../model";
import type { CardFilterKind, CardFilterState } from "../board/filter-options";
import { cardStrings } from "./strings";
import { TaskRenameDialog } from "./rename-dialog";
import { taskOperationIssue } from "../availability";
import { taskIssueText } from "./availability-tag";
import type { TaskOperation } from "../../../shared/task-availability";
import { PointMenu } from "../../ui/menu/point-menu";
import { UnreadIcon } from "./unread-icon";

export const CARD_MENU_WIDTH = 280;

export interface CardMenuActions {
  open?(): void;
  rename?(): void;
  autoTitle?(): void;
  autoTitlePending?: boolean;
  autoTitleLeading?: ReactNode;
  /** A subtask's card: its parent task's tab, unless the parent is archived. */
  openParent?(): void;
  /** A subtask's card: scrolls the board to its parent's card, as the parent link does. */
  revealParent?(): void;
  /** Copies `text`; `label` is the row's English name, which the toast echoes. */
  copy(text: string, label: string): void;
  /** The board's Filter rows: which apply to this card and are on, and choosing one. */
  filters?: { state: CardFilterState; select(by: CardFilterKind): void };
  /** Present only while the card can be stopped. */
  stop?(withChildren: boolean): void;
  /** A parent's running and waiting subtasks: Stop gets "only this / with subtasks". */
  children: number;
  childrenOnly?: boolean;
  /** "Stop with subtasks"'s mark, as the card's own stop menu draws it, in the danger colour. */
  stopAllLeading?: ReactNode;
  read?(): void;
  readChildren?: {
    resolve(parent: TaskCard, child: TaskChild): TaskCard | undefined;
    press(child: TaskCard): void;
  };
  /** A done task: Mark unread, to the left of Archive. */
  unread?(): void;
  /** The menu icon colour. The leading callback is handed the row's fill, not this. */
  iconColor?: string;
  unarchive?(): void;
  /** A task in review or done: Archive, as Paseo's own. */
  archive?(): void;
}

/**
 * A card's right-click menu: open its tab (a subtask's also opens its
 * parent's, or shows the parent's card); copy its session ID, title,
 * workspace and project; filter the board to its agent, workspace or
 * project; then whatever the card can do right now (Stop, Mark read,
 * Mark unread, Unarchive, Archive). A copy whose value the card lacks is left out, so
 * is a write the task cannot take, and so is an empty group.
 */
export function cardMenuSections(card: TaskCard, strings: ReturnType<typeof cardStrings>, given: CardMenuActions): MenuSection[] {
  const allowed = cardPermissions(card);
  const actions = {
    ...given,
    rename: canRename(card) ? given.rename : undefined,
    autoTitle: allowed.autoTitle ? given.autoTitle : undefined,
    read: allowed.read ? given.read : undefined,
    unread: allowed.unread ? given.unread : undefined,
    stop: allowed.stop ? given.stop : undefined,
    archive: allowed.writable ? given.archive : undefined,
    unarchive: allowed.writable ? given.unarchive : undefined,
  };
  const location = card.location;
  const copies: [key: string, label: string, toast: string, icon: string, shortcut: string, text: string | null][] = [
    // A provider subagent's id is its tool call's, not a session's.
    ["copy-id", strings.copySessionId, "Copy session ID", "Hash", "I", card.subagent ? null : card.id],
    ["copy-title", strings.copyTitle, "Copy title", "Type", "C", card.title.trim() || null],
    ["copy-workspace", strings.copyWorkspace, "Copy workspace name", "Folder", "W", location.workspaceTitle ?? location.workspaceName],
    ["copy-project", strings.copyProject, "Copy project name", "Box", "P", location.projectName],
  ];
  const readChildren = allowed.read ? given.readChildren : undefined;
  const childrenToRead = readChildren ? card.children.filter(child => readChildren.resolve(card, child)) : [];
  const stop = actions.stop;
  const filters = actions.filters;
  // Each row's second line names the value it filters to. Labels are not a
  // card filter; the rest stay in FILTER_GROUP_ORDER (Agent, project, workspace).
  const filterRows: [CardFilterKind, string, string, string, string | null][] = [
    ["agent", strings.filterAgent, "Bot", "G", card.providerLabel || card.provider],
    ["project", strings.filterProject, "Box", "P", location.projectName],
    ["workspace", strings.filterWorkspace, "Folder", "W", location.workspaceTitle ?? location.workspaceName ?? location.branch],
  ];
  const filterItems = filters
    ? filterRows.flatMap(([by, label, icon, shortcut, detail]) => {
        const on = filters.state[by];
        return on === null ? [] : [{ key: `filter-${by}`, label, icon, shortcut, detail: detail ?? undefined, checked: on, onSelect: () => filters.select(by) }];
      })
    : [];
  const sections: MenuSection[] = [
    {
      key: "open",
      items: [
        ...(actions.open ? [{ key: "open", label: strings.openTab, icon: "ArrowUpRight", shortcut: "Enter", onSelect: actions.open }] : []),
        ...(!card.subagent && actions.rename ? [{ key: "rename", label: strings.renameTitle, icon: "Pencil", shortcut: "R", keepOpen: true, onSelect: actions.rename }] : []),
        ...(!card.subagent && actions.autoTitle ? [{ key: "auto-title", label: actions.autoTitlePending ? strings.autoTitlePending : strings.autoTitle, icon: "Sparkles", shortcut: "T", leading: actions.autoTitleLeading, disabled: actions.autoTitlePending, onSelect: actions.autoTitle }] : []),
        ...(readChildren && childrenToRead.length ? [{
          key: "read-children", label: strings.markChildrenRead, icon: "ListChecks", shortcut: "M",
          onSelect: () => {
            for (const row of childrenToRead) {
              const child = readChildren.resolve(card, row);
              if (child) readChildren.press(child);
            }
          },
        }] : []),
        ...(actions.openParent ? [{ key: "open-parent", label: strings.openParent, icon: "CornerLeftUp", shortcut: "O", onSelect: actions.openParent }] : []),
        ...(actions.revealParent ? [{ key: "reveal-parent", label: strings.revealParentCard, icon: "LocateFixed", shortcut: "B", onSelect: actions.revealParent }] : []),
      ],
    },
    {
      key: "copy",
      items: copies
        .filter((entry): entry is [string, string, string, string, string, string] => !!entry[5])
        .map(([key, label, toast, icon, shortcut, text]) => ({ key, label, icon, shortcut, onSelect: () => actions.copy(text, toast) })),
    },
    {
      key: "filter",
      items: filterItems.length
        ? [{ key: "filter", label: strings.filter, icon: "Filter", shortcut: "F", submenu: [{ key: "filter", items: filterItems }] }]
        : [],
    },
    {
      key: "actions",
      items: [
        ...(stop
          ? [
              !actions.childrenOnly && actions.children > 0
                ? {
                    key: "stop",
                    label: strings.stop,
                    icon: "Power",
                    shortcut: "S",
                    danger: true,
                    submenu: [
                      {
                        key: "stop",
                        items: [
                          { key: "stop-only", label: strings.stopOnlyThis, icon: "Power", shortcut: "S", danger: true, onSelect: () => stop(false) },
                          { key: "stop-all", label: strings.stopWithChildren, icon: "ListTree", shortcut: "A", leading: actions.stopAllLeading, hint: String(actions.children), danger: true, onSelect: () => stop(true) },
                        ],
                      },
                    ],
                  }
                : { key: "stop", label: actions.childrenOnly ? strings.stopChildren : strings.stop, icon: "Power", shortcut: "S", danger: true, onSelect: () => stop(actions.childrenOnly === true) },
            ]
          : []),
        ...(actions.read ? [{ key: "read", label: strings.markRead, icon: "CheckCheck", shortcut: "U", onSelect: actions.read }] : []),
        // A static node: `leading`'s function is called with the row fill, which would paint this mark as a hole.
        ...(actions.unread ? [{ key: "unread", label: strings.markUnread, shortcut: "N", leading: <UnreadIcon size={MENU.icon} color={actions.iconColor ?? "#737373"} />, onSelect: actions.unread }] : []),
        ...(actions.unarchive ? [{ key: "unarchive", label: strings.details.unarchive, icon: "ArchiveRestore", shortcut: "A", onSelect: actions.unarchive }] : []),
        ...(actions.archive ? [{ key: "archive", label: strings.details.archive, icon: "Archive", shortcut: "A", onSelect: actions.archive }] : []),
      ],
    },
  ];
  // A write the task cannot take is left out, as a copy without a value is, never shown greyed; the
  // backend refuses it anyway. That includes the first check ("checking"): the row appears once it passes.
  const operations: Record<string, TaskOperation> = { rename: "rename", "auto-title": "autoTitle", unarchive: "unarchive", archive: "archive", read: "read" };
  return sections
    .map((section) => ({ ...section, items: section.items.filter((item) => {
      const operation = operations[item.key];
      return !operation || !taskOperationIssue(card, operation);
    }) }))
    .filter((section) => section.items.length > 0);
}

/**
 * Copy from a menu that closes as the row is chosen: straight through the
 * SDK, so the toast still comes after the menu has gone (`useCopy` drops a
 * copy whose owner unmounted). The toast speaks the settings page's
 * language, as every other copy does.
 */
export function useMenuCopy(): (text: string, label: string) => void {
  const toast = useToast();
  const latest = useRef(toast);
  latest.current = toast;
  return useRef((text: string, label: string) => {
    const language = getEnhancerPreferences().language;
    copyText(text).then(
      () => latest.current.show(copiedToast(label, language)),
      () => latest.current.error(toolbarLabel(COPY_FAILED_MESSAGE, language)),
    );
  }).current;
}

/**
 * Right click opens at the pointer in the web top layer. Tablet long presses
 * anchor a popover to the touch; phones use the host's modal with inline actions.
 */
export function CardContextMenu(props: {
  point: { x: number; y: number } | null;
  card: TaskCard;
  strings: ReturnType<typeof cardStrings>;
  actions: Omit<CardMenuActions, "copy">;
  theme: PluginTheme;
  /**
   * A menu key pressed on the focused card with no menu open: its row runs
   * as if chosen here, and the menu is drawn only to show a row's submenu
   * (Filter, Stop with subtasks). A key no row takes closes at once.
   */
  shortcut?: string;
  onClose(): void;
}) {
  const { point } = props;
  const copy = useMenuCopy();
  const [editing, setEditing] = useState(false);
  const sections = cardMenuSections(props.card, props.strings, { ...props.actions, copy, rename: () => setEditing(true), iconColor: props.actions.iconColor ?? props.theme.colors.foregroundMuted });
  const scale = useTasksFontScale();
  // Read once, on the menu's first render: what the key did is not redone when the card changes.
  const [shortcut] = useState(() => (props.shortcut ? cardMenuShortcut(sections, props.shortcut) : null));
  useLayoutEffect(() => {
    if (!shortcut || shortcut.kind === "submenu") return;
    if (shortcut.kind === "select") {
      shortcut.item.onSelect?.();
      if (shortcut.item.keepOpen) return;
    }
    props.onClose();
    // Once, on mount, as the key was pressed once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (shortcut && shortcut.kind === "none") return null;
  if (shortcut && shortcut.kind === "select" && !editing) return null;
  if (editing) {
    return <TaskRenameDialog card={props.card} agentId={props.card.id} title={props.card.title} strings={props.strings} theme={props.theme} onClose={props.onClose}
      blockedReason={taskOperationIssue(props.card, "rename") ? taskIssueText(taskOperationIssue(props.card, "rename")!, props.strings === cardStrings("en") ? "en" : "zh") : undefined}
      autoTitleBlockedReason={taskOperationIssue(props.card, "autoTitle") ? taskIssueText(taskOperationIssue(props.card, "autoTitle")!, props.strings === cardStrings("en") ? "en" : "zh") : undefined}
      canAutoTitle={Boolean(props.actions.autoTitle)} autoTitlePending={props.actions.autoTitlePending} />;
  }
  if (point) {
    return <PointMenu point={point} sections={sections} theme={props.theme} width={CARD_MENU_WIDTH} submenuWidth={SUBMENU_WIDTH} initialKey={shortcut?.kind === "submenu" ? props.shortcut : undefined}
      closeLabel={toolbarLabel("Close menu", props.strings === cardStrings("en") ? "en" : "zh")} testID="task-card-menu" onClose={props.onClose} />;
  }
  if (!point) {
    const colors = props.theme.colors;
    return (
      <Modal title={props.card.title} open onOpenChange={(open) => !open && props.onClose()}>
        <Modal.Content contentContainerStyle={{ paddingVertical: 8, paddingHorizontal: SHEET_SURFACE_INSET, gap: 0 }}>
          <TasksTypography theme={props.theme}>
            <View {...pluginRoot} testID="task-card-menu">
              {sections.map((section, index) => (
                <View key={section.key} style={index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 6, paddingTop: 6, marginHorizontal: -SHEET_SURFACE_INSET, paddingHorizontal: SHEET_SURFACE_INSET } : undefined}>
                  {section.items.flatMap((item) => item.submenu ? item.submenu.flatMap((group) => group.items) : [item]).map((item) => {
                    const color = item.danger ? colors.statusDanger : colors.foreground;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="menuitem"
                        accessibilityLabel={item.label}
                        accessibilityState={{ disabled: item.disabled }}
                        disabled={item.disabled}
                        onPress={() => {
                          item.onSelect?.();
                          if (!item.keepOpen) props.onClose();
                        }}
                        style={{ minHeight: taskControlHeight(44, scale), paddingHorizontal: SHEET_SURFACE_PADDING, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 8, opacity: item.disabled ? 0.5 : 1 }}
                      >
                        {(typeof item.leading === "function" ? item.leading(color) : item.leading) ?? (item.icon ? <Icon name={item.icon} size={18} color={item.danger ? colors.statusDanger : colors.foregroundMuted} /> : null)}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color }}>{item.label}</Text>
                          {item.detail ? <Text numberOfLines={1} style={{ fontSize: F.sm, color: colors.foregroundMuted }}>{item.detail}</Text> : null}
                        </View>
                        {item.hint ? <Text style={{ fontSize: F.sm, color: colors.foregroundMuted }}>{item.hint}</Text> : null}
                        {item.checked ? <Icon name="Check" size={18} color={colors.accent} /> : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </TasksTypography>
        </Modal.Content>
      </Modal>
    );
  }
}

/**
 * What a menu key does on a card's menu, by the menu's own key rule
 * (`menuKeyReducer`): run a row, open a row's submenu, or nothing.
 */
export function cardMenuShortcut(sections: readonly MenuSection[], key: string): { kind: "select"; item: MenuItem } | { kind: "submenu" } | { kind: "none" } {
  const items = selectableItems(sections);
  const result = menuKeyReducer(MENU_FOCUS, key, items, null);
  if (result.effect?.type === "select") return { kind: "select", item: items[result.effect.index]! };
  if (result.handled && result.focus.open !== null) return { kind: "submenu" };
  return { kind: "none" };
}

/** Stop's and Filter's submenus. */
const SUBMENU_WIDTH = 220;
