import { canWriteBoard, ownsBoard } from "../board/access";
import { performanceLog } from "../../debug/metrics";
import { useHomeDirectory } from "../../state/home-directory";
import React, { memo, useMemo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { TaskText as Text, HOST_LINE, HOST_FONT as F, laneTitle, TASK_MONO, useSystemFontScale, useTasksFontScale, taskControlHeight } from "../typography";
import { densityOf, labelLimitCount, type CardSettings } from "../../../shared/tasks-settings";
import { useHover } from "../../ui/use-hover";
import { hoverFill } from "../hover-fill";
import { liftedButtonOutline, liftStyle, scaleStyle, surfaceLift, type SurfaceLift } from "./surface-lift";
import { useCopy } from "../../ui/use-copy";
import { openLink } from "../../components/open-link";
import { linearBadge } from "../linear";
import { LinearContext } from "./linear-provider";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { remotePlural, remoteText } from "../../i18n/overlay";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { duration, PREVIEW_REVEAL } from "../../ui/tokens/motion";
import { CARD_RADIUS } from "../../ui/tokens/card";
import type { PermissionButton, StopPhase } from "../actions";
import { cardActions } from "../actions/card-actions";
import { activeStopChildren } from "../actions/stop-targets";
import { useTasksLanguage, type TasksLanguage } from "../i18n";
import { archivable, archiveOnHost, hostKeyOf, opensInPaseo, openOnHost, pressOnHost, revealOnHost, taskKey, openParent, parentOpensInPaseo, remoteCard, remoteUnarchiveBlocked, turnRunning, type StatusKind, type TaskCard, type TaskChild, type TaskHost } from "../model";
import { cardErrorReset, contextRatio, formatCardError, tildePath } from "./format";
import { errorAction } from "./error-action";
import { cardStart, cardTimer, cardWaitLength, startHint, timerHint, waitedHint, waitedLabel } from "./card-time";
import { CardHints, hintProps, tipProps, type CardHintTexts } from "./card-hints";
import { useTime, type TaskClock, type TimeSource } from "./clock";
import { ContextRing, contextRingTone, formatSessionCost, formatTokenCount } from "./context-ring";
import { CONTEXT_RING_BITMAPS } from "./context-ring-bitmaps";
import { agentPillColors, BrandMark, branchPillColors, hostPillColors, neutralPillColors, type AgentPillColors } from "./brand-mark";
import { THINKING_ICON } from "./mode-icons";
import { subagentFacts } from "../subagent-type";
import { identityColor, ProjectIcon, projectViewKey } from "./project-icon";
import { DEFAULT_HOST_BADGE } from "../board/host-badges";
import { branchHint, hostHint } from "./pill-hints";
import { SpinnerRing, StatusIcon, StoppedMark } from "./status-icon";
import { UnreadIcon } from "./unread-icon";
import { TitleLoading } from "./title-loading";
import { TitleUndo } from "./title-undo";
import { useRevealedTitle } from "./title-reveal";
import type { TodoSummary } from "../data/todo-summary";
import { scrollingTodoHeight, TodoRow } from "./todo-row";
import { detailScrollProps } from "./detail-scrollbar";
import { scrollingSubtaskHeight, SubtaskRow } from "./subtask-row";
import { SubagentLabel } from "./subagent-label";
import { prepareSubtaskToggle, SubtaskPanel } from "./subtask-panel";
import { subtaskFinished } from "./details-format";
import { ActionRow, useActionFit } from "./action-row";
import { CardButton } from "./action-buttons";
import { ActionPressable, useLiftPress, usePressCue } from "./action-pressable";
import { buttonHue, cardButtonHeight, COMPACT_CARD_BUTTON_HEIGHT, CONFIRM_STOP_ICON, keepsAnswerLabel, requestLook, webTransition } from "./action-style";
import { CardContextMenu } from "./card-menu";
import { PlanViewButton, TaskPlanDialog } from "./plan-dialog";
import { bindContextMenu, openToolbarDetailsLayer } from "../../web";
import { ArchivedTag, parentTag } from "./archived-tag";
import { CascadeMenu, MENU, type MenuSection } from "../../ui/menu/cascade-menu";
import type { CardFilterKind, CardFilterState } from "../board/filter-options";
import { layoutMenu } from "../../ui/menu/menu-model";
import { BUTTON_LINE, buttonOutline } from "../board/board-style";
import { tipChrome } from "./panel";
import { cardStrings, requestDividerLabel, requestTitle, subtaskSummary, waitingHint } from "./strings";
import { TagMark } from "./tag-mark";
import { pillTint, readableOn, taskTokens, type TaskTokens } from "./tokens";
import { mix, mixBorder, withAlpha } from "../../components/theme-tokens";
import { fadeGradientStyle } from "../../ui/fade-gradient";
import { useTitleUpdateState, type TitleUpdateControl } from "../actions/title-update";
import { AvailabilityCorner, shownIssue } from "./availability-tag";
import { taskOperationIssue } from "../availability";
import { CutCardSurface } from "./cut-card-surface";
import { TicketHead, TicketTail, type TicketLook } from "./ticket-card-surface";
import { useErrorDismissal } from "../data/error-dismissals";

import type { SearchPrompt } from "../data/search-first-prompts";
import { searchBreadcrumb, searchBranch, searchLabels, searchSnippet, taskSearchHits } from "../data/search-hits";
import { highlightText, SearchHitSummary, useSearchClip } from "./search-highlight";

export interface CardCallbacks {
  titleUpdates?: TitleUpdateControl;
  onSearchPromptRetry?(card: TaskCard): void;
  /**
   * Jump to the agent's tab (`navigation.openAgent`). Absent on hosts without navigation: hide Open tab.
   * `via`: the host of the card it was pressed on (the agent, or its parent, runs there); none for the board's own.
   */
  onOpen?(agentId: string, via?: TaskHost): void;
  /**
   * Scroll the board to a card and highlight it (child → parent link).
   * `parentId`: a provider subagent's parent, whose tab opens instead while
   * the subagent has no card on the board. `via`: the host of the card it
   * was pressed on (its parent link, a subtask row); none for the board's own.
   * `subagentParentId`: `string` when revealing a provider subagent row, `null` for a real agent.
   */
  onReveal(agentId: string, parentId?: string, via?: TaskHost, subagentParentId?: string | null): void;
  /**
   * Stop, if the card is stoppable and Stop is available. `dialog`: a context
   * menu's Stop, which asks in a dialog instead of arming the button.
   */
  onStop?(card: TaskCard, options?: { withChildren?: boolean; dialog?: boolean }): void;
  onRemoteStop?: CardCallbacks["onStop"];
  onCancelStop?(agentId: string): void;
  /** Mark read, if the card is readable and the server reaches the daemon. */
  onRead?(card: TaskCard): void;
  readableChild?(parent: TaskCard, child: TaskChild): TaskCard | undefined;
  onRemoteRead?(card: TaskCard): void;
  onRemoteUnread?(card: TaskCard): void;
  /** Mark unread, for a done card: it moves to review. */
  onUnread?(card: TaskCard): void;
  /** Archive a local provider subagent card (plugin-side mark). */
  onSubagentArchive?(card: TaskCard): void;
  /** Unarchive a local provider subagent card (plugin-side mark). */
  onSubagentUnarchive?(card: TaskCard): void;
  /** Unarchive an archived task on the card's host. */
  onUnarchive?(agentId: string, via?: TaskHost): void;
  /** Archive a done task, as Paseo's own Archive does. `via`: the card's host, on the all-hosts board. */
  onArchive?(agentId: string, scope?: "self" | "tree", via?: TaskHost): void;
  onPermission?(card: TaskCard, button: PermissionButton): void;
  /** Request the details sheet or sidebar. */
  onDetails?(card: TaskCard): void;
  /** The card menu's Filter: show only this card's agent, workspace or project; again, clear it. */
  onFilter?(card: TaskCard, by: CardFilterKind): void;
  /** Which of those filters apply to the card and are on, read as its menu opens. */
  filterState?(card: TaskCard): CardFilterState;
  /** Claim the held touch before opening the menu; false suppresses a press after a swipe. */
  onLongPress?(): boolean | void;
  /**
   * A press on the body chooses the card for the details sidebar instead of
   * opening its tab; on desktop a second click right after opens the tab.
   */
  onSelect?(card: TaskCard): void;
}

export interface TaskCardViewProps extends CardCallbacks {
  card: TaskCard;
  todo?: TodoSummary | null;
  todoExpanded?: boolean;
  /** `key`: the task's `taskKey`, so another host's task under the id does not open expanded. */
  onTodoExpandedChange?(key: string, expanded: boolean): void;
  searchQuery?: string;
  searchPrompt?: SearchPrompt;
  searchPromptUnavailable?: boolean;
  /** Field switches after `effectiveCard`. */
  fields: CardSettings;
  /** Maximum visible lines for the task title, saved on this device. */
  titleLines?: number | null;
  theme: PluginTheme;
  /** Phone layout (`layout.compact`): must/default/details-only tiers, larger type and targets. */
  compact: boolean;
  /** Board-owned so virtualisation, lane changes and animation copies keep the same expansion. */
  subtasksExpanded?: boolean;
  onSubtasksExpandedChange?(key: string, expanded: boolean): void;
  /** The permission buttons for `card.permission` (from `permissionButtons`). */
  permissionButtons: PermissionButton[];
  stopPhase: StopPhase;
  /** A mark read is on its way: the button waits, disabled. */
  readPending?: boolean;
  /** A mark unread is on its way: the button waits, disabled. */
  unreadPending?: boolean;
  /** An unarchive is on its way: the button spins, and a second press does nothing. */
  unarchivePending?: boolean;
  /** An archive is on its way: the button spins, and a second press does nothing. */
  archivePending?: boolean;
  /** Keyboard focus ring. */
  focused: boolean;
  /** The live board card's id for aria-activedescendant; motion copies have none. */
  focusId?: string;
  /** The 1 s highlight after a parent link scrolled here. */
  highlighted: boolean;
  /** The card the details sidebar shows. */
  current?: boolean;
  /** A fixed instant (ms) for the timer: previews and tests. Beats `clock`. */
  now?: number;
  /**
   * The board's clock, ticking once a second while visible. Only the timer
   * text reads it, so a tick re-renders that text and not the card.
   */
  clock?: TaskClock;
  /** The board's language; read from the preferences when absent. */
  language?: TasksLanguage;
  /** False stops the running ring (a hidden pane, a static preview). Default true. */
  animated?: boolean;
  /** False keeps the model, branch and folder pills plain: a static preview copies nothing. Default true. */
  copyable?: boolean;
  /** The host's id: with the project id it keys the project icon's colour, as Paseo's sidebar does. */
  hostId?: string;
  /**
   * True while a card of the ring's details or the warning corner's hint opens past the card's edges.
   * The card's own zIndex counts only inside the slot that holds it, so the slot rises instead,
   * over what the lane draws after it (the next cards, the filter hint).
   */
  onOverlayChange?(open: boolean): void;
}

const WEB = Platform.OS === "web";
/** No hover: the stop button and the subtask jump buttons stay visible. */
const TOUCH = !WEB;
/** Between the footer's timer and its buttons. */
const FOOT_GAP = 6;
/**
 * The card and a subtask row hold buttons of their own, so on web they must not
 * be buttons: React Native Web draws `role="button"` as a `<button>`, and a
 * `<button>` inside another is invalid HTML (React reports it, and Paseo shows
 * the error badge). As a `group` the Pressable is a focusable `<div>`: a click
 * on the body presses it, Enter on it while focused presses it (RNW's
 * PressResponder), and an inner button's click and keydown stop propagating
 * before they reach it. Native has no such nesting rule, and the responder
 * system gives a touch to the innermost Pressable, so it keeps the button role.
 */
const CONTAINER_ROLE = WEB ? ({ role: "group" } as const) : ({ accessibilityRole: "button" } as const);
/** Touch: a long press. */
const LONG_PRESS_MS = 450;
/**
 * The card a single click just chose, and how to open its tab. Choosing a card
 * can bring in the floating details panel and scroll the lanes clear of it, so
 * a double click's second click often lands on the panel or on another card. A
 * capture listener on the document takes that second click, wherever it lands,
 * and opens the card the first one chose. Any other click disarms it.
 */
let armedOpen: { id: string; open(agentId: string): void } | null = null;
let doubleClickListening = false;

function armDoubleClick(id: string, open: (agentId: string) => void) {
  armedOpen = { id, open };
  if (doubleClickListening || typeof document === "undefined") return;
  doubleClickListening = true;
  document.addEventListener(
    "click",
    (event) => {
      const armed = armedOpen;
      armedOpen = null;
      // `detail` counts the clicks at the system's double-click speed.
      if (!armed || event.detail !== 2 || (event.target as Element | null)?.closest?.('[data-testid="pill-linear"]')) return;
      event.preventDefault();
      event.stopPropagation();
      armed.open(armed.id);
    },
    true,
  );
}
const NBSP = "\u00a0";
/** " > " between meta segments; non-breaking, since a web text box drops a leading space. */
const SEPARATOR = `${NBSP}\u203a${NBSP}`;
const PARENT_SHRINK = 1000;

// --- Geometry (Linear's issue card, measured on the desktop app) -------------

interface Metrics {
  padH: number;
  padTop: number;
  padBottom: number;
  /** Meta row: project, workspace, parent; muted, one line. */
  metaSize: number;
  metaLine: number;
  /** Meta row to title row. */
  titleGap: number;
  titleSize: number;
  titleLine: number;
  /** The minimum aligned icon column and the error mark's box. */
  iconSlot: number;
  iconBox: number;
  /** Title to pills, pills to footer, footer to a lane block. */
  rowGap: number;
  pillHeight: number;
  pillText: number;
  pillLine: number;
  pillPad: number;
  /** A pill's icons and brand mark, and the gap between them. */
  pillIcon: number;
  pillGap: number;
  icon: number;
  footSize: number;
  footLine: number;
  /** Lane block text. */
  blockSize: number;
  blockLine: number;
}

/**
 * A pill's text against the card's small text (meta row, footer): at the same
 * size the pills read as loud as the title beside them, so they sit a notch
 * under it. A ratio, not a size, so the pills follow whatever step the card's
 * text takes, and TaskText scales both with the interface size.
 */
const PILL_TEXT_RATIO = 11 / 12;
/** A pill holds one line, so its line sits tighter than the ramp's 1.4. */
const PILL_LINE_RATIO = 1.25;

function pillType(small: number): Pick<Metrics, "pillText" | "pillLine"> {
  const text = small * PILL_TEXT_RATIO;
  return { pillText: text, pillLine: Math.round(text * PILL_LINE_RATIO) };
}

// Text sizes are steps of the host's type ramp (`HOST_FONT`), which TaskText scales with the user's interface size.
const DESKTOP: Metrics = {
  padH: 12,
  padTop: 10,
  padBottom: 12,
  metaSize: F.sm,
  metaLine: HOST_LINE.sm,
  titleGap: 5,
  // At `sm` on desktop the title read no louder than the meta row and pills around it.
  get titleSize() {
    return laneTitle().size;
  },
  get titleLine() {
    return laneTitle().line;
  },
  iconSlot: 14,
  iconBox: 16,
  rowGap: 10,
  pillHeight: 20,
  ...pillType(F.sm),
  pillPad: 8,
  pillIcon: 11,
  pillGap: 5,
  icon: 12,
  footSize: F.sm,
  footLine: HOST_LINE.sm,
  blockSize: F.sm,
  blockLine: HOST_LINE.sm,
};

const PHONE: Metrics = {
  padH: 14,
  padTop: 12,
  padBottom: 14,
  metaSize: F.sm,
  metaLine: HOST_LINE.sm,
  titleGap: 6,
  titleSize: F.base,
  titleLine: HOST_LINE.base,
  iconSlot: 18,
  iconBox: 20,
  rowGap: 12,
  pillHeight: 24,
  ...pillType(F.sm),
  pillPad: 9,
  pillIcon: 12,
  pillGap: 6,
  icon: 14,
  footSize: F.sm,
  footLine: HOST_LINE.sm,
  blockSize: F.sm,
  blockLine: HOST_LINE.smRead,
};

const GAP = 6;
const tabular: TextStyle = { fontVariant: ["tabular-nums"] };

/**
 * Stop's hover entrance on web: a fade with the preview's 4px drift in from
 * the card's right edge, then a plain fade out. RNW compiles keyframes only
 * through `StyleSheet.create`. Native shows Stop all the time, so has none.
 */
const STOP_EXIT_MS = duration.fast;
const stopMotion = WEB
  ? StyleSheet.create({
      enter: {
        // A string: RNW drops an array transform inside keyframes.
        animationKeyframes: [{ from: { opacity: 0, transform: `translateX(${PREVIEW_REVEAL.shift}px)` } }],
        animationDuration: `${PREVIEW_REVEAL.ms}ms`,
        animationTimingFunction: "cubic-bezier(0.33, 1, 0.68, 1)",
      } as ViewStyle,
      exit: {
        animationKeyframes: [{ to: { opacity: 0 } }],
        animationDuration: `${STOP_EXIT_MS}ms`,
        animationTimingFunction: "ease-out",
        animationFillMode: "forwards",
      } as ViewStyle,
    })
  : null;

/** True for `ms` after `shown` turns false, so a control can fade out before it unmounts. */
function useLeaving(shown: boolean, ms: number): boolean {
  const [was, setWas] = useState(shown);
  const [leaving, setLeaving] = useState(false);
  if (was !== shown) {
    setWas(shown);
    setLeaving(!shown && ms > 0);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(false), ms);
    return () => clearTimeout(timer);
  }, [leaving, ms]);
  return leaving;
}

// --- What the card shows ----------------------------------------------------

/** The rows and pills a card draws for a field set; pure, so tier and collapse rules are testable. */
export interface CardLayout {
  /** The model pill: brand mark (`brand`) and the model, or the provider's name when the model is off or unknown. */
  modelPill: boolean;
  brand: boolean;
  model: boolean;
  thinking: boolean;
  project: boolean;
  /** Paseo's project icon before the project name: its image, or the generated initial square. */
  projectAvatar: boolean;
  workspace: boolean;
  branch: boolean;
  gitStatus: boolean;
  folder: boolean;
  path: boolean;
  pullRequest: boolean;
  labels: number;
  labelLimit: number;
  timer: boolean;
  context: boolean;
  subtasks: boolean;
  failure: boolean;
  permission: boolean;
}

/**
 * Desktop follows the switches. Compact keeps the must tier whatever the
 * switches say (status, title, agent, model, thinking, timer, actions,
 * permission, failure), lets the default tier follow them (project,
 * project icon, workspace, branch, first label, subtasks) and never draws the
 * details-only tier (folder, path, git status, PR).
 */
export function cardLayout(card: TaskCard, fields: CardSettings, compact: boolean): CardLayout {
  const location = card.location;
  const project = fields.project && !!location.projectName;
  const ratio = contextRatio(card.context);
  const path = !compact && fields.path && !!location.cwd;
  const projectAvatar = project && fields.projectIcon;
  return {
    modelPill: compact || fields.provider || fields.model,
    brand: compact || fields.provider,
    model: !!card.modelLabel && (compact || fields.model),
    thinking: !!card.thinkingLabel && (compact || fields.thinking),
    project,
    projectAvatar,
    workspace: fields.workspace && !!location.workspaceName,
    branch: fields.branch && !!location.branch,
    gitStatus: !compact && fields.branch && fields.gitStatus && !!location.branch && location.git !== null,
    folder: !compact && !path && fields.folder && !!location.folder,
    path,
    pullRequest: !compact && fields.pullRequest && location.pullRequest !== null,
    labels: fields.labels ? card.labels.length : 0,
    labelLimit: compact ? 1 : labelLimitCount(fields.labelLimit),
    timer: compact || fields.timer,
    context: turnRunning(card) && ratio !== null && (compact ? ratio > 0.8 : fields.context),
    subtasks: fields.subtasks && card.children.length > 0,
    // A running child changes the lane, but the parent still owns its failure.
    failure: (card.lane === "review" || card.lane === "done" || card.failedWhileWaiting === true) && !!card.error,
    permission: card.lane === "needs_input" && card.permission !== null,
  };
}

/**
 * The request's summary after its title, unless the title already says it:
 * "Run npm run db:migrate · npm run db:migrate" reads the command twice.
 */
function summaryBeyondTitle(title: string, summary: string | null): string | null {
  if (!summary) return null;
  const words = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
  return words(title).includes(words(summary)) ? null : summary;
}

/** The subtasks pill's groups, most urgent first. */
const SUBTASK_ORDER: readonly StatusKind[] = ["needs_input", "running", "failed", "unread", "done", "archived"];

/** A status's colour for a tint: the StatusIcon band for running, the theme's status roles otherwise. */
function statusTint(kind: StatusKind, tokens: TaskTokens): string | null {
  if (kind === "running") return tokens.status.running;
  if (kind === "needs_input") return tokens.warning;
  if (kind === "failed") return tokens.danger;
  if (kind === "unread") return tokens.success;
  return null;
}

// --- Overlays and control hover ----------------------------------------------

/**
 * RNW gives every View `position: relative; z-index: 0`, so each one is a
 * stacking context: an overlay's own zIndex only counts inside its row, and a
 * later sibling row (transparent, but still a hit target) sits above it. The
 * rows that hold overlays (the stop menu, the phone action bar's menu) are
 * therefore raised above the rows after them.
 */
export const OVERLAY_ROW_Z = 2;

/** The search summary's own top margin, above its rule (`SearchHitSummary`). */
const SEARCH_SUMMARY_GAP = 6;

/**
 * The subtask mark: a small dot by the top-right corner, this wide. Its centre
 * sits on the corner's diagonal, with the fold and the context ring
 * (`cornerLayout`), in the same place whether or not the corner is folded.
 */
export const MARK_DOT = { size: 3.5 } as const;
/**
 * The box the mark is drawn in, then scaled down to `MARK_DOT.size`.
 * On the web, Chrome snaps each edge of a box to whole pixels on its own, so
 * a 3.5 pt box at a fractional offset (a lane's width rarely divides evenly)
 * painted 3 by 4 and its 50% radius drew an oval. A box whose side is whole
 * in points and in device pixels at the common densities (1, 1.25, 1.5,
 * 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5) stays square wherever it lands, and the
 * scale after layout is not snapped.
 */
export const MARK_DOT_BOX = 8;
/** The mark's hue reads at least this far from the card (a black logo on a dark card). */
const MARK_CONTRAST = 3;
/** The mark at rest: this much of the muted foreground, mixed into the card. */
const MARK_REST_ALPHA = 0.5;
/** A grey hue (a black logo) reads at least this far from the resting grey, so turning active shows. */
const MARK_REST_CONTRAST = 3.5;
/** A hue whose channels spread less than this (0-255) is grey: only those are lifted off the resting grey. */
const MARK_GREY_CHROMA = 24;

function chroma(hex: string): number {
  const value = mix(hex, hex, 0);
  if (!/^#[0-9a-f]{6}$/i.test(value)) return 255;
  const channels = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels);
}

/**
 * The subtask mark's hue while the card is hovered, chosen or focused: an
 * uploaded icon's theme colour (worked out by the server; grey until then, or
 * when it cannot be read), or the generated square's identity colour, so it
 * matches the avatar beside it. Pulled toward the foreground until it stands
 * off the card, and a grey one until it stands off the resting grey too. At
 * rest the mark is grey (`markRest`).
 */
export function markHue(location: TaskCard["location"], hostId: string | null | undefined, tokens: TaskTokens, backdrops: readonly string[] = [tokens.card.background]): string {
  const hue = location.projectIcon ? location.projectIconColor ?? tokens.foregroundMuted : identityColor(projectViewKey(location, hostId));
  const visible = readableOn(hue, backdrops, tokens.foreground, MARK_CONTRAST);
  // A grey hue (black on a dark card ends up grey) goes on toward the foreground, off the resting grey.
  return chroma(visible) < MARK_GREY_CHROMA ? readableOn(visible, [markRest(tokens, tokens.card.background)], tokens.foreground, MARK_REST_CONTRAST) : visible;
}

/**
 * The subtask mark's grey while the card is at rest: the muted foreground
 * mixed into the card's fill, opaque.
 */
export function markRest(tokens: TaskTokens, fill: string): string {
  return mix(fill, tokens.foregroundMuted, MARK_REST_ALPHA);
}

const ariaHidden = (): ViewProps =>
  Platform.OS === "web" ? ({ "aria-hidden": true } as ViewProps) : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" };

/**
 * A subtask card's mark (`MARK_DOT`), its centre `inset` in from the top and
 * right. It is decoration, so neither touch nor a screen reader finds it.
 */
function CornerMark(props: { color: string; inset: number }) {
  const { size } = MARK_DOT;
  const { inset } = props;
  const box = MARK_DOT_BOX;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: inset - box / 2,
        right: inset - box / 2,
        width: box,
        height: box,
        borderRadius: box / 2,
        transform: [{ scale: size / box }],
        backgroundColor: props.color,
        zIndex: OVERLAY_ROW_Z + 2,
        ...webTransition,
      }}
      testID="task-card-subtask-mark"
      {...ariaHidden()}
    />
  );
}

/** The archived tag's space after the parent link. */
const ARCHIVED_TAG_GAP = 6;
/** Where the meta text fades out before the context ring. */
const META_FADE_WIDTH = 20;
/** A clipped line on web: RNW draws one-line text with an ellipsis and ignores `ellipsizeMode`. */
const CLIP_TEXT = (Platform.OS === "web" ? { textOverflow: "clip" } : {}) as TextStyle;

/**
 * The end of a clipped line fading into the card (`META_FADE_WIDTH`): one
 * continuous gradient of the card's fill over the text's last points.
 */
function EdgeFade(props: { color: string }) {
  return (
    <View
      pointerEvents="none"
      style={[{ position: "absolute", top: 0, bottom: 0, right: 0, width: META_FADE_WIDTH }, fadeGradientStyle(props.color, "to right")]}
      testID="task-card-meta-fade"
      {...ariaHidden()}
    />
  );
}

function ErrorDismissButton(props: { label: string; size: number; iconSize: number; hitSlop: number; color: string; background: string; tokens: TaskTokens; onPress(event: GestureResponderEvent): void }) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={props.label} hitSlop={props.hitSlop} {...hoverProps} onPress={props.onPress}
      style={({ pressed }) => [{ width: props.size, height: props.size, borderRadius: props.size / 2, alignItems: "center", justifyContent: "center", backgroundColor: hoverFill(props.background, props.tokens.foreground, hovered, pressed, "transparent") }, webTransition]}>
      <Icon name="X" size={props.iconSize} color={props.color} />
    </Pressable>
  );
}

const VISIBLE_ROWS = 8;
const SCROLL_EDGE_EPS = 2;
const SCROLL_EDGE_FADE_HEIGHT = 22;

/** Edge fade overlay for a scrolling card list: sits over the obscured top or bottom edge without changing layout height. */
function ScrollEdgeFade({ edge, color, rightInset, testID }: {
  edge: "top" | "bottom";
  color: string;
  rightInset: number;
  testID: string;
}) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      {...ariaHidden()}
      style={[
        {
          position: "absolute",
          left: 0,
          right: rightInset,
          ...(edge === "top" ? { top: 0 } : { bottom: 0 }),
          height: SCROLL_EDGE_FADE_HEIGHT,
          zIndex: 2,
        },
        fadeGradientStyle(color, edge === "top" ? "to top" : "to bottom"),
      ]}
    />
  );
}

function CardListSection({ style, rowHeight, rightBleed, count, background, testID, scrollTestID, children }: {
  style: StyleProp<ViewStyle>;
  rowHeight?: number;
  rightBleed: number;
  count: number;
  background: string;
  testID: string;
  scrollTestID: string;
  children: ReactNode;
}) {
  const maxHeight = rowHeight ? rowHeight * VISIBLE_ROWS : 0;
  const metrics = useRef({ offset: 0, viewport: 0, content: 0 });
  const [, redraw] = React.useReducer((revision: number) => revision + 1, 0);
  useEffect(() => {
    if (!rowHeight) metrics.current = { offset: 0, viewport: 0, content: 0 };
  }, [rowHeight]);
  const fades = ({ offset, viewport, content }: typeof metrics.current) => {
    const range = (content || count * (rowHeight ?? 0)) - (viewport || maxHeight);
    return {
      obscuredTop: Math.min(offset, range) > SCROLL_EDGE_EPS,
      obscuredBottom: range - Math.max(0, offset) > SCROLL_EDGE_EPS,
    };
  };
  // Scrolling changes only the two fades. Keep the latest offset for resizes.
  const update = (offset: number, viewport: number, content: number) => {
    const before = fades(metrics.current);
    metrics.current = { offset, viewport, content };
    const after = fades(metrics.current);
    if (before.obscuredTop !== after.obscuredTop || before.obscuredBottom !== after.obscuredBottom) redraw();
  };
  const { obscuredTop, obscuredBottom } = fades(metrics.current);
  return (
    <View style={style} testID={testID}>
      {rowHeight ? (
        <View style={{ position: "relative" }}>
          <ScrollView
            testID={scrollTestID}
            nestedScrollEnabled
            scrollEventThrottle={16}
            {...detailScrollProps("inset")}
            onLayout={(event) => {
              update(metrics.current.offset, event.nativeEvent.layout.height, metrics.current.content);
            }}
            onContentSizeChange={(_width, height) => update(metrics.current.offset, metrics.current.viewport, height)}
            onScroll={({ nativeEvent }) => {
              const viewport = nativeEvent.layoutMeasurement?.height;
              const content = nativeEvent.contentSize?.height;
              update(nativeEvent.contentOffset.y, viewport > 0 ? viewport : metrics.current.viewport,
                content > 0 ? content : metrics.current.content);
            }}
            style={{ flexGrow: 0, marginLeft: -6, marginRight: -rightBleed, maxHeight }}
            contentContainerStyle={{ paddingLeft: 6, paddingRight: rightBleed }}
          >
            {children}
          </ScrollView>
          {obscuredTop ? <ScrollEdgeFade edge="top" color={background} rightInset={WEB ? 6 : 0} testID={`${testID}-fade-top`} /> : null}
          {obscuredBottom ? <ScrollEdgeFade edge="bottom" color={background} rightInset={WEB ? 6 : 0} testID={`${testID}-fade-bottom`} /> : null}
        </View>
      ) : children}
    </View>
  );
}

// --- The card -----------------------------------------------------------------

function TaskCardViewImpl(given: TaskCardViewProps) {
  performanceLog.count("card.render");
  // Another host's task runs under that machine's home, not this one's: its paths stay whole.
  const localHome = useHomeDirectory();
  const home = remoteCard(given.card) ? undefined : localHome;
  // An archived task has no Open, here or on its subtasks: Paseo would show another tab.
  // A provider subagent's card supports Mark read, Mark unread, and plugin-side Archive/Unarchive,
  // but has no Stop, Permission, or Title updates. Open opens its parent's tab (the board's `onOpen`).
  const opened = given.card.subagent
    ? { ...given, onStop: undefined, onArchive: undefined, onUnarchive: undefined, onPermission: undefined, titleUpdates: undefined }
    : opensInPaseo(given.card) ? given : { ...given, onOpen: undefined };
  const props = remoteCard(given.card)
    ? { ...opened, ...cardActions(given.card, opened), onSubagentArchive: undefined, onSubagentUnarchive: undefined }
    : opened;
  const { card, fields, compact, theme } = props;
  const scale = useTasksFontScale();
  const fontScale = useSystemFontScale();
  const tokens = taskTokens(theme);
  const look = tokens.card;
  const preferred = useTasksLanguage();
  const language = props.language ?? preferred;
  const strings = cardStrings(language);
  const waiting = waitingHint(card, strings);
  const toast = useToast();
  const [errorDismissed, dismissError] = useErrorDismissal(card);
  const titleUpdate = useTitleUpdateState(props.titleUpdates, card.id);
  // The title streams in under the sweep, then holds until the rename reaches the card.
  const streamedTitle = titleUpdate.state === "running" ? titleUpdate.text?.replace(/\s+/g, " ").trim() : undefined;
  const shownTitle = useRevealedTitle(streamedTitle || (titleUpdate.state === "done" ? titleUpdate.title : card.title),
    Boolean(streamedTitle) || titleUpdate.state === "done", props.animated !== false);
  const updatingTitle = titleUpdate.state === "running" || titleUpdate.state === "done" && shownTitle !== titleUpdate.title;
  const previousTitle = useRef(card.title);
  useEffect(() => {
    if (titleUpdate.state === "done" && shownTitle === titleUpdate.title) {
      props.titleUpdates?.finishReveal(card.id);
      if (card.title === titleUpdate.title || previousTitle.current !== card.title) props.titleUpdates?.dismiss(card.id);
    }
    if (titleUpdate.state === "error" && previousTitle.current !== card.title) props.titleUpdates?.dismiss(card.id);
    previousTitle.current = card.title;
  }, [card.title, card.id, props.titleUpdates, titleUpdate, shownTitle]);
  const m = compact ? PHONE : DESKTOP;
  const titleIconSize = Math.round(m.titleSize * scale) * fontScale;
  const iconSlot = Math.max(m.iconSlot, titleIconSize);
  const buttonHeight = compact ? COMPACT_CARD_BUTTON_HEIGHT : cardButtonHeight();
  const layout = cardLayout(card, fields, compact);
  const query = props.searchQuery ?? "";
  const titleClip = useSearchClip(shownTitle, updatingTitle ? "" : query, 2);
  const searchHits = useMemo(() => taskSearchHits(card, query, { ...cardLayout(card, fields, compact), path: layout.path && tildePath(card.location.cwd, home).toLowerCase().includes(query), title: !updatingTitle && titleClip.visible }, props.searchPrompt?.state === "ready" ? props.searchPrompt.text : undefined, props.searchPrompt?.field, home), [card, card.title, fields, compact, query, props.searchPrompt, updatingTitle, titleClip.visible, home]);
  const hasHiddenHits = searchHits.some((hit) => !hit.visible);
  const minimalSummary = densityOf(fields) === "minimal" && hasHiddenHits;
  const searchPromptUnavailable = props.searchPromptUnavailable || !card.autoReadTimeline || card.closed;
  const promptNote = query && props.searchPrompt && props.searchPrompt.state !== "ready" && props.searchPrompt.state !== "none"
    ? props.searchPrompt.state === "error" || props.searchPrompt.state === "idle" && searchPromptUnavailable
      ? props.searchPrompt.field === "conversation" ? strings.searchHits.conversationUnavailable : strings.searchHits.unavailable
      : props.searchPrompt.field === "conversation" ? strings.searchHits.conversationLoading : strings.searchHits.loading : undefined;
  const mark = (value: string, branch = false) => highlightText(value, query, tokens.isDark, branch);
  const [searchOpen, setSearchOpen] = useState(false);
  const [metaWidth, setMetaWidth] = useState(0);
  // On web the hover is the DOM's, child controls included (`bindRowHover`):
  // RNW's Pressable ends an ancestor's hover as soon as the pointer enters an
  // inner Pressable (its `hover:lock` event), which dropped the Stop button
  // the moment the pointer reached it. Native keeps the Pressable's own hover.
  const rootRef = useRef<View>(null);
  const { hovered, hoverProps } = useHover(rootRef);
  // A pointer's press shows at once; a finger's after a still 100 ms, and a scroll or the host's pan clears it.
  const cardPress = usePressCue(hovered);
  const [menuOpen, setMenuOpen] = useState(false);
  const [archiveMenuOpen, setArchiveMenuOpen] = useState(false);
  const [stopAll, setStopAll] = useState(false);
  // Standalone previews own their state; board cards and motion copies share the board's.
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = props.subtasksExpanded ?? localExpanded;
  const [localTodoExpanded, setLocalTodoExpanded] = useState(false);
  const todoExpanded = props.todoExpanded ?? localTodoExpanded;
  const [ringOpen, setRingOpen] = useState(false);
  // The warning corner's hint is open (hovered, focused or pinned): the card rises over the next one.
  const [cornerOpen, setCornerOpen] = useState(false);
  const overlayOpen = ringOpen || cornerOpen;
  const { onOverlayChange } = props;
  useEffect(() => {
    if (!overlayOpen || !onOverlayChange) return;
    onOverlayChange(true);
    return () => onOverlayChange(false);
  }, [overlayOpen, onOverlayChange]);
  // The meta row's widths while a context ring shares it: kept in a ref so
  // only flipping the clipped-fade boolean re-renders the card on mount.
  const metaFitRef = useRef({ row: 0, text: 0, tag: 0 });
  const [, setMetaCutState] = useState(false);
  // Right click and tablet long press keep their window point.
  // Opened for one task occurrence (`menuKey`): a host switch or provider retry under the same id closes it.
  const menuKey = (target: TaskCard) => target.subagent ? `${taskKey(target)}\u0000${target.parent?.id ?? ""}\u0000${target.timing.updatedAt}` : taskKey(target);
  const [menu, setMenu] = useState<{ at: { x: number; y: number; shortcut?: string } | "touch"; key: string } | null>(null);
  const menuAt = menu && menu.key === menuKey(card) ? menu.at : null;
  // "View plan": the plan request it was opened on, so a newer plan closes it.
  const [planOpen, setPlanOpen] = useState<string | null>(null);
  useLayoutEffect(
    () =>
      bindContextMenu(rootRef.current, (point, target, shortcut) => {
        if ((target as Element | null)?.closest?.('[data-testid="task-card-menu"], [data-testid="pill-linear"]')) return;
        setMenu({ at: shortcut ? { ...point, shortcut } : point, key: menuKey(latest.current.card) });
      }),
    [],
  );

  const latest = useRef(props);
  latest.current = props;

  const parentHover = useHover();

  // Hover hints: each mark registers what it means under a key; the card's
  // hint layer reads the text only when a pointer rests on that mark.
  const hintTexts = useRef<CardHintTexts>(new Map());
  hintTexts.current.clear();
  const hint = (key: string, text: () => string | null) => {
    hintTexts.current.set(key, () => text() ?? "");
    return key;
  };
  const lines = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join("\n");
  const { pair } = strings.hint;

  // The menu owns dismissal while open.
  const wasHovered = useRef(false);
  useEffect(() => {
    if (hovered === wasHovered.current) return;
    wasHovered.current = hovered;
    if (hovered || menuOpen) return;
    const current = latest.current;
    if (current.stopPhase === "confirming") current.onCancelStop?.(taskKey(current.card));
  }, [hovered, menuOpen]);

  // A failed card stands out in danger red; the highlight and the sidebar's card still win.
  const failed = card.status === "failed" || card.failedWhileWaiting === true;
  // A finger on a phone card paints its press tint, kept while its menu is open.
  const lit = hovered || menuAt !== null;
  // A card never scales, so reduced motion changes nothing here.
  const cardLift = surfaceLift(hovered, cardPress.pressed, false, "card", cardPress.input);
  const phonePressed = compact && (cardLift.finger || menuAt !== null);
  const background = props.highlighted
    ? look.highlight
    : props.current
      ? look.current
      : failed
        ? phonePressed ? look.failedHover : look.failed
        : phonePressed ? look.hoverBackground : look.background;
  const activeChildren = activeStopChildren(card).length;
  const canStop = (card.stoppable || activeChildren > 0) && !!props.onStop;
  const childrenOnly = !card.stoppable;
  const parentStop = canStop && !childrenOnly && activeChildren > 0;
  // Every waiting request, of any kind, takes a section of its own: the task's
  // controls (Stop, Open) on a row above a labelled divider, the request and
  // its answers below it. Only the divider's label (`requestDividerLabel`) and
  // what an answer does differ: Allow, Deny and a plan's choices answer in
  // place, a question's options as written, "View questions" opens its form
  // and an unknown request's "Answer" opens the tab.
  const requestSection = layout.permission;
  const questionSection = requestSection && card.permission?.kind === "question";
  const footStop = canStop && (TOUCH || requestSection || card.lane !== "needs_input");
  const showStop = footStop && !compact && (TOUCH || requestSection || hovered || props.stopPhase !== "idle" || menuOpen);
  // Mark read takes Stop's place: a card is never both (Stop needs a running
  // or waiting agent, Mark read one in review).
  const canRead = !canStop && card.readable === true && !!props.onRead;
  const readPending = props.readPending === true;
  const showRead = canRead && !compact && (TOUCH || hovered || readPending);
  // Mark unread sits to the left of Archive. A done card is never also readable.
  const canUnread = card.lane === "done" && !card.archived && !!props.onUnread;
  const unreadPending = props.unreadPending === true;
  const showUnread = canUnread && !compact && (TOUCH || hovered || unreadPending);
  // "Open tab" comes with them on a desktop card, or alone on one with neither;
  // a question's "Answer" already opens the tab.
  // A subtask's card adds "Open parent" before it, unless the parent is archived (Paseo would show another tab).
  const parentOpens = !!props.onOpen && parentOpensInPaseo(card);
  // A provider subagent has no tab of its own: its Open would open the parent's, so "Open parent" is its only one.
  const ownTab = !card.subagent;
  const canOpen = !compact && !!props.onOpen && (ownTab || parentOpens) && !(layout.permission && props.permissionButtons.some((button) => button.kind === "open"));
  const questionAnswerRow = layout.permission && props.permissionButtons.some((button) => button.kind === "question");
  // A request's control row stays put, as a question's does with "View questions": Open shows without hover.
  // A question answered only inline keeps its Open on hover, as before.
  const showOpen = canOpen && (questionAnswerRow || (requestSection && !questionSection) || TOUCH || hovered || showStop || showRead);
  // An archived task has Unarchive where Open tab was: Paseo opens it only once it is back.
  const canUnarchive = canWriteBoard(card.host) && card.archived === "agent" && (card.subagent ? !!props.onSubagentUnarchive : !!props.onUnarchive);
  const unarchivePending = props.unarchivePending === true;
  const showUnarchive = canUnarchive && !compact && (TOUCH || hovered || unarchivePending);
  // A task in review or done can be archived from its card, before Open tab.
  const canArchive = canWriteBoard(card.host) && archivable(card) && (card.subagent ? !!props.onSubagentArchive : !!props.onArchive);
  const archivePending = props.archivePending === true;
  const showArchive = canArchive && !compact && (TOUCH || hovered || archivePending || archiveMenuOpen);
  const showControl = showStop || showRead || showUnread || showOpen || showUnarchive || showArchive;
  const reducedMotion = useReducedMotion();
  const controlLeaving = useLeaving(showControl && !TOUCH, reducedMotion ? 0 : STOP_EXIT_MS);
  const read = {
    tokens,
    strings,
    pending: readPending,
    disabled: !!taskOperationIssue(card, "read"),
    unread: !failed,
    hint: hint("action-read", () => strings.markRead),
    onPress: () => props.onRead?.(card),
  };
  const pressStop = (withChildren: boolean) => {
    setMenuOpen(false);
    setStopAll(withChildren);
    props.onStop?.(card, { withChildren });
  };
  const stop = {
    tokens,
    strings,
    phase: props.stopPhase,
    all: props.stopPhase === "confirming" ? stopAll : childrenOnly,
    childrenOnly,
    parent: parentStop,
    count: activeChildren,
    menuOpen,
    hint: hint("action-stop", () => props.stopPhase === "confirming" ? (stopAll ? strings.confirmStopAll : strings.confirmStop) : childrenOnly ? strings.stopChildren : strings.stop),
    onPress: () => pressStop(props.stopPhase === "confirming" ? stopAll : childrenOnly),
    onToggleMenu: () => setMenuOpen((open) => !open),
    onCloseMenu: () => setMenuOpen(false),
    closeMenuLabel: toolbarLabel("Close menu", language),
    theme,
    onPick: pressStop,
  };

  // A provider subagent's card is drawn dashed: it stands for work inside its parent's session.
  const dashed = !!card.subagent;
  // A subtask's card (a Paseo agent with a parent, or a provider subagent's dashed card) marks its
  // top-right corner in its project's colour. Grey at rest; the project's colour while the card is
  // hovered, chosen in the sidebar or focused.
  // An unavailable card folds its top-right corner over; its dot, in the same place, sits on the flap.
  const issue = shownIssue(card.availability?.issue);
  const fold = issue ? mix(background, tokens.foreground, tokens.isDark ? FOLD_TINT.dark : FOLD_TINT.light) : null;
  const markActive = lit || props.current || props.focused;
  const cornerMark = card.parent !== null && !card.parent.detached
    ? markActive ? markHue(card.location, props.hostId, tokens, fold ? [fold] : undefined) : markRest(tokens, fold ?? background)
    : null;
  // Desktop hover, a pointer's press and a finger's press step the line and raise the shadow; the card keeps its size.
  // An open menu keeps both so the card it belongs to stays raised.
  const raised = menuAt !== null || cardLift.shadow;
  const lined = menuAt !== null || cardLift.line;
  const hued = props.highlighted || props.current || failed;
  const borderColor = props.highlighted ? tokens.accent : props.current ? look.currentBorder : failed ? look.failedBorder : lined ? tokens.borderStrong : look.border;
  // A hued line keeps its colour; on a dark theme, where the shadow does not read, it gains a line inside.
  const shadows = [...(lined && hued && tokens.isDark ? [`inset 0 0 0 1px ${borderColor}`] : []), raised ? look.shadowHover : look.shadow];
  // Focus is neutral and outside the card; selection owns the accent fill and hairline.
  const focusRing = props.focused && (!WEB || issue) ? `0px 0px 0px 1px ${tokens.foregroundMuted}` : undefined;
  if (focusRing) shadows.push(focusRing);
  const borderWidth = dashed ? 1 : StyleSheet.hairlineWidth;
  const shadow = shadows.join(", ");
  // A scheduled task's card is a ticket: notched at both sides between its
  // title and the rows below, the notches joined by a dashed rule. Its
  // sections draw the surface (`TicketHead`, `TicketTail`), as a cut card's do.
  // With no row below the title it keeps an empty stub there to cut above.
  const scheduled = card.scheduled === true;
  const cardStyle = {
    paddingHorizontal: m.padH,
    paddingTop: m.padTop,
    paddingBottom: m.padBottom,
    // Linear's card: radius 8 (measured: the arc settles 16 device px in at 2x), a hairline.
    borderRadius: CARD_RADIUS,
    // A dashed hairline breaks up into dots: the dashes take a whole point.
    borderWidth,
    borderStyle: dashed ? "dashed" : "solid",
    borderColor: issue ? "transparent" : borderColor,
    backgroundColor: issue ? "transparent" : background,
    boxShadow: issue ? "none" : shadow,
    zIndex: menuOpen || archiveMenuOpen || searchOpen ? 30 : hovered || cornerOpen ? 2 : 1,
    // Both Tab and composite navigation use the same outline. Unlike the
    // hover shadow it changes at once, so a departing focus cannot linger.
    ...(WEB ? { outlineStyle: props.focused && !issue ? "solid" : undefined, outlineWidth: 1, outlineColor: tokens.foregroundMuted, outlineOffset: 2 } : null),
    ...webTransition,
  } as ViewStyle;

  const text = (size: number, line: number, color: string, weight: TextStyle["fontWeight"] = "400"): TextStyle => ({
    fontSize: size,
    lineHeight: line,
    color,
    fontWeight: weight,
  });
  const muted = tokens.foregroundMuted;
  const sectionBorder = look.buttonBorder;
  const block: ViewStyle = {
    marginTop: m.rowGap,
    paddingTop: m.rowGap,
  };
  // Every inner block rule is 0.5 pt (inset box-shadow on web so Chromium does
  // not snap it to 1 px); failed cards tint their reason and subtask rules in
  // danger, selected or not.
  const topRule = (color: string): ViewStyle => buttonOutline(color, { right: null, bottom: null, left: null });

  const location = card.location;
  const metaParts: string[] = [];
  if (layout.project && location.projectName) metaParts.push(location.projectName);
  if (layout.workspace && location.workspaceName) metaParts.push(location.workspaceName);
  const metaText = query ? searchBreadcrumb(layout.project ? location.projectName ?? "" : "", layout.workspace ? location.workspaceName ?? "" : "", query, metaWidth ? Math.floor(metaWidth / (m.metaSize * scale * 0.65)) : 35) : metaParts.join(SEPARATOR);
  // On the all-hosts board the host pill keeps the meta row even without a location.
  const hasMeta = metaText !== "" || card.parent !== null || card.host !== undefined;
  const corner = cornerLayout(m, scale, borderWidth);
  const hit = issue ? warningHit(m, hasMeta ? m.metaLine : m.titleLine, scale) : null;

  // The context ring at the end of the agent pill; without that pill, at the
  // top right: on the meta row, or on the title row when the meta row has
  // nothing to say. Its details card opens downwards over the rows below, so
  // the ring's row is raised above them while it shows.
  const ratio = contextRatio(card.context);
  const ringInPill = layout.modelPill && layout.context && ratio !== null && card.context !== null;
  const ringFor = (line: number, hasHistory = false, inPill = false) =>
    layout.context && ratio !== null && card.context ? (
      <ContextMeter
        tokens={tokens}
        strings={strings}
        compact={compact}
        line={line}
        nudge={hasHistory ? 0 : ringNudge(m, line, scale)}
        inPill={inPill}
        context={card.context}
        ratio={ratio}
        cost={card.usage?.totalCostUsd ?? null}
        theme={theme}
        onOpenChange={setRingOpen}
      />
    ) : null;
  const ringZ = ringOpen ? OVERLAY_ROW_Z + 1 : undefined;

  // Meta row ---------------------------------------------------------------
  const avatar = layout.projectAvatar;
  const metaStyle = text(m.metaSize, m.metaLine, muted);
  const parentLabel = card.parent ? card.parent.title ?? strings.parentUnknown : null;
  // Inferred links use the corner icon and put the parent's archive state in its tip.
  let parentArchive: string | null = null;
  if (card.parent?.archivedAs === "workspace") parentArchive = strings.workspaceArchived;
  else if (card.parent?.archivedAs === "agent" || (card.parent?.missing && card.parent.archived === true)) parentArchive = strings.archived;
  const historyTip = card.parent?.detached ? strings.parentHistoryHint(parentArchive, card.parent.archived) : null;
  const shownParentTag = historyTip === null ? parentTag(parentArchive, null) : null;
  const metaLine = Math.round(m.metaLine * scale);
  const historySize = CONTEXT_RING_BITMAPS.card.size;
  // Beside a context ring the text fades out before it instead of ending in
  // an ellipsis: clipped, with the fade only once the text no longer fits.
  const metaRing = hasMeta && !ringInPill ? ringFor(m.metaLine, historyTip !== null) : null;
  const clip = metaRing !== null;
  const tagSpace = shownParentTag !== null ? metaFitRef.current.tag + ARCHIVED_TAG_GAP : 0;
  const metaCut = clip && metaFitRef.current.row > 0 && metaFitRef.current.text + tagSpace >= metaFitRef.current.row - 0.5;
  const metaClipRef = useRef({ clip, hasTag: shownParentTag !== null, cut: metaCut });
  metaClipRef.current = { clip, hasTag: shownParentTag !== null, cut: metaCut };
  const fit = (key: "row" | "text" | "tag") =>
    clip
      ? (event: LayoutChangeEvent) => {
          const width = event.nativeEvent.layout.width;
          if (metaFitRef.current[key] === width) return;
          metaFitRef.current[key] = width;
          const state = metaClipRef.current;
          const nextTagSpace = state.hasTag ? metaFitRef.current.tag + ARCHIVED_TAG_GAP : 0;
          const nextCut = state.clip && metaFitRef.current.row > 0 && metaFitRef.current.text + nextTagSpace >= metaFitRef.current.row - 0.5;
          if (nextCut !== state.cut) setMetaCutState(nextCut);
        }
      : undefined;
  const clipText = clip ? CLIP_TEXT : null;
  // A pill that copies takes the touch, so it carries the card's long press too.
  const longPress = compact || TOUCH ? (event: GestureResponderEvent) => {
    if (props.onLongPress?.() === false) return;
    const at = compact ? "touch" as const : { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
    setMenu({ at, key: menuKey(card) });

  } : undefined;
  const copyOn = props.copyable !== false;
  const copyOf = (text: string, toast: string) => (copyOn ? { text, toast } : undefined);
  const host = card.host;
  const metaRow = hasMeta ? (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: GAP, minHeight: metaLine, zIndex: ringZ }}
      testID="task-card-meta"
    >
      {avatar ? (
        // Centred in the status icon's slot, so the meta and title text start together.
        <View
          style={{ width: iconSlot, alignItems: "center" }}
          {...hintProps(location.projectName ? hint("project", () => pair(strings.hint.project, location.projectName!)) : undefined)}
        >
          <ProjectIcon location={location} size={m.icon} hostId={host?.id ?? props.hostId} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }} onLayout={query ? (event) => { fit("row")?.(event); setMetaWidth(event.nativeEvent.layout.width); } : fit("row")} testID="task-card-meta-body">
        <View style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }} onLayout={fit("text")} testID="task-card-meta-text">
          {metaText ? (
            <Text
              numberOfLines={1}
              ellipsizeMode={clip ? "clip" : "tail"}
              style={[metaStyle, { flexShrink: 1, minWidth: 0 }, clipText]}
              testID="task-card-meta-location"
              {...hintProps(
                hint("location", () =>
                  lines(
                    layout.project && location.projectName && pair(strings.hint.project, location.projectName),
                    layout.workspace && location.workspaceName && pair(strings.hint.workspace, location.workspaceName),
                    location.cwd && pair(strings.hint.path, tildePath(location.cwd, home)),
                  ),
                ),
              )}
            >
              {mark(metaText)}
            </Text>
          ) : null}
          {metaText && parentLabel !== null ? (
            <Text style={[metaStyle, { flexShrink: 0 }]}>{SEPARATOR}</Text>
          ) : null}
          {parentLabel !== null ? (
            // The parent link gives way first: it shrinks a thousand times faster
            // than "project > workspace", which only truncates once the link is gone.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.revealParent}
              onPress={() => revealOnHost(card.parent!.id, card, props.onReveal)}
              {...parentHover.hoverProps}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: PARENT_SHRINK, minWidth: 0, overflow: "hidden" }}
              testID="task-card-meta-parent"
              {...hintProps(hint("parent", () => pair(strings.details.parent, historyTip !== null ? `${parentLabel} \u00b7 ${strings.parentHistory}` : parentLabel)))}
            >
              <View style={{ flexShrink: 0 }}>
                <Icon name="CornerLeftUp" size={Math.round(m.metaSize * scale)} color={parentHover.hovered ? tokens.foreground : muted} />
              </View>
              <Text
                numberOfLines={1}
                ellipsizeMode={clip ? "clip" : "tail"}
                style={[metaStyle, { flexShrink: 1, minWidth: 0 }, clipText, parentHover.hovered ? { color: tokens.foreground } : null]}
              >
                {parentLabel}
              </Text>
            </Pressable>
          ) : null}
          {metaCut ? <EdgeFade color={background} /> : null}
        </View>
        {shownParentTag !== null ? (
          <View {...tipProps(pair(strings.details.parent, shownParentTag.label))} style={{ marginLeft: ARCHIVED_TAG_GAP, flexShrink: 0 }} onLayout={fit("tag")} testID="task-card-meta-parent-tag-tip">
            <ArchivedTag tokens={tokens} label={shownParentTag.label} icon={shownParentTag.icon} testID="task-card-meta-archived" />
          </View>
        ) : null}
      </View>
      {host ? (
        <HostPill
          host={host}
          tokens={tokens}
          compact={compact}
          strings={strings}
          language={language}
          copy={copyOf(host.label, "Copy host name")}
          onLongPress={longPress}
          hint={hint("host", () => hostHint(host, strings))}
        />
      ) : null}
      {metaRing}
      {historyTip !== null ? (
        <View
          {...tipProps(historyTip)}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${strings.parentHistory} · ${historyTip}`}
          style={{ width: historySize, height: metaLine, flexShrink: 0, justifyContent: "center", marginRight: -ringNudge(m, m.metaLine, scale) }}
          testID="task-card-meta-history"
        >
          <Icon name="Unlink" size={historySize} color={muted} />
        </View>
      ) : null}
    </View>
  ) : null;

  // Title row --------------------------------------------------------------
  const titleRow = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: GAP,
        marginTop: hasMeta ? m.titleGap : 0,
        zIndex: hasMeta ? undefined : ringZ,
      }}
      testID="task-card-title-row"
    >
      <View
        style={{ width: iconSlot, alignItems: "center" }}
        {...hintProps(hint("status", () => lines(pair(strings.hint.status, card.stoppedManually ? strings.hint.stopped : strings.status[card.status]), waiting, card.subagent && strings.subagentCard)))}
      >
        <StatusIcon
          kind={card.stoppedManually ? "stopped" : card.status}
          size={titleIconSize}
          height={Math.round(m.titleLine * scale) * fontScale}
          theme={theme}
          backdrop={background}
          animated={props.animated}
        />
      </View>
      {card.subagent ? <SubagentLabel language={language} tokens={tokens} testID="task-card-session-label" /> : null}
      {updatingTitle ? <TitleLoading title={shownTitle} titleLines={props.titleLines} mutedColor={tokens.foregroundMuted}
        // A band of light: towards the card's fill on a light theme, keeping the glyphs
        // readable under it, and the text color on a dark one.
        highlightColor={tokens.isDark ? tokens.foreground : mix(background, tokens.foregroundMuted, 0.45)}
        animated={props.animated} accessibilityLabel={strings.autoTitlePending}
        style={[text(m.titleSize, m.titleLine, tokens.foreground, "500"), WEB ? ({ overflowWrap: "anywhere" } as TextStyle) : null]} /> : <Text
        numberOfLines={props.titleLines === null ? undefined : props.titleLines ?? 2}
        ellipsizeMode="tail"
        style={[
          text(m.titleSize, m.titleLine, tokens.foreground, "500"),
          { flex: 1, minWidth: 0 },
          WEB ? ({ overflowWrap: "anywhere" } as TextStyle) : null,
        ]}
        ref={titleClip.ref}
        onLayout={titleClip.onLayout}
        onTextLayout={titleClip.onTextLayout}
        testID="task-card-title"
        {...hintProps(hint("title", () => shownTitle))}
      >
        {mark(shownTitle)}
      </Text>}
      {hasMeta || ringInPill ? null : ringFor(m.titleLine)}
      <View pointerEvents="box-none" style={{ position: "absolute", right: -6, top: 0 }}>
        <TitleUndo agentId={card.id} control={props.titleUpdates} tokens={tokens} language={language} touch={compact || TOUCH} fadeColor={background} />
      </View>
    </View>
  );

  // Pills ------------------------------------------------------------------
  const pill = { tokens, compact, language, searchQuery: query };
  const pills: ReactNode[] = [];
  // Model and thinking in one item, in the brand's borderless status-pill colours:
  // the mark and the model, a middle dot, then the Brain icon and the thinking level. With the model
  // pill off the thinking level keeps a neutral pill of its own.
  const agentColors = agentPillColors(tokens, card.provider);
  const thinking = layout.thinking ? card.thinkingLabel : null;
  // A subagent's card shows the provider's facts line (type, model, effort, tokens) in the model's place.
  // Its type as the timeline's icon (`subagentFacts`); the hint keeps the whole line.
  const subagent = card.subagent ? subagentFacts(card.subagent.subtitle, card.subagent.type) : null;
  const facts = subagent?.full ?? null;
  if (layout.modelPill) {
    // A subagent whose line names its model or effort draws it as an agent's, model and effort, without the tokens;
    // with no model named (inherited) the agent's name stands in, as on any card without one.
    const named = layout.model && card.modelLabel ? card.modelLabel : card.providerLabel;
    const model = subagent && !card.modelLabel && !card.thinkingLabel ? (subagent.text ?? card.providerLabel) : named;
    const name = facts ? `${card.providerLabel} ${facts}` : model === card.providerLabel ? model : `${card.providerLabel} ${model}`;
    pills.push(
      <Pill
        key="model"
        {...pill}
        testID="pill-model"
        // The row rises above the footer, but wrapped siblings stack inside that row.
        style={ringOpen ? { zIndex: 1 } : undefined}
        solid={agentColors}
        lead={layout.brand ? <BrandMark provider={card.provider} hostId={card.host?.id} size={m.pillIcon} tokens={tokens} /> : undefined}
        icon={subagent?.icon ?? undefined}
        label={model}
        accessibilityLabel={thinking && !facts ? `${name} ${thinking}` : name}
        copy={facts ? undefined : copyOf(model, model === card.providerLabel ? "Copy agent" : "Copy model name")}
        onLongPress={longPress}
        hint={hint("model", () => (facts ? lines(card.providerLabel, facts) : lines(pair(strings.hint.model, name), thinking && pair(strings.hint.thinking, thinking))))}
      >
        {thinking ? (
          <>
            {/* The dot sits closer than the pill's gap: the glyph brings its own side bearings. */}
            <Text
              style={{ fontSize: m.pillText, lineHeight: m.pillLine, color: mix(agentColors.background, agentColors.text, 0.7), marginHorizontal: -3 }}
              testID="agent-pill-dot"
            >
              ·
            </Text>
            <Icon name={THINKING_ICON} size={m.pillIcon} color={agentColors.icon} />
            <Text
              numberOfLines={1}
              style={{ fontSize: m.pillText, lineHeight: m.pillLine, color: agentColors.text, flexShrink: 0 }}
              testID="agent-pill-thinking"
            >
              {thinking}
            </Text>
          </>
        ) : null}
        {ringInPill ? ringFor(m.pillLine, true, true) : null}
      </Pill>,
    );
  } else if (thinking) {
    pills.push(
      <Pill
        key="thinking"
        {...pill}
        testID="pill-thinking"
        solid={neutralPillColors(tokens, muted)}
        icon={THINKING_ICON}
        label={thinking}
        hint={hint("thinking", () => pair(strings.hint.thinking, thinking))}
      />,
    );
  }
  if (layout.branch && location.branch) {
    pills.push(
      // The branch: a faint blue fill, a blue icon and the name in monospace.
      <Pill
        key="branch"
        {...pill}
        testID="pill-branch"
        solid={branchPillColors(tokens)}
        icon="GitBranch"
        label={location.branch}
        mono
        copy={copyOf(location.branch, "Copy branch name")}
        onLongPress={longPress}
        hint={hint("branch", () => branchHint(location, strings))}
      >
        {layout.gitStatus && location.git ? (
          <GitStatus git={location.git} tokens={tokens} size={m.pillText} line={m.pillLine} />
        ) : null}
      </Pill>,
    );
  }
  if (layout.path) {
    pills.push(
      <Pill
        key="path"
        {...pill}
        testID="pill-path"
        icon="FolderOpen"
        label={tildePath(location.cwd, home)}
        copy={copyOf(location.cwd, "Copy path")}
        onLongPress={longPress}
        hint={hint("path", () => pair(strings.hint.path, tildePath(location.cwd, home)))}
      />,
    );
  } else if (layout.folder && location.folder) {
    pills.push(
      <Pill
        key="folder"
        {...pill}
        testID="pill-folder"
        icon="Folder"
        label={location.folder}
        copy={copyOf(location.folder, "Copy folder name")}
        onLongPress={longPress}
        hint={hint("folder", () => lines(pair(strings.hint.folder, location.folder!), tildePath(location.cwd, home)))}
      />,
    );
  }
  if (layout.labels > 0) {
    const shown = searchLabels(card.labels, layout.labelLimit, query);
    shown.forEach((label) => {
      pills.push(
        <Pill
          key={`label-${label.name}`}
          {...pill}
          testID={`pill-label-${label.name}`}
          clear
          // The pill has no fill, so the tag's hole takes the card's, hovered or not.
          lead={<TagMark size={m.pillIcon} color={label.color ?? tokens.foregroundMuted} hole={background} />}
          label={label.name}
          copy={copyOf(label.name, "Copy label name")}
          onLongPress={longPress}
          hint={hint(`label-${label.name}`, () => pair(strings.hint.label, label.name))}
        />,
      );
    });
    const hidden = card.labels.length - shown.length;
    if (hidden > 0) {
      pills.push(
        <Pill
          key="labels-more"
          {...pill}
          clear
          testID="pill-labels-more"
          label={`+${hidden}`}
          tabular
          accessibilityLabel={card.labels
            .filter((label) => !shown.includes(label))
            .map((label) => label.name)
            .join(", ")}
          hint={hint("labels-more", () =>
            pair(
              strings.hint.moreLabels,
              card.labels
                .filter((label) => !shown.includes(label))
                .map((label) => label.name)
                .join(", "),
            ),
          )}
        />,
      );
    }
  }
  if (layout.pullRequest && location.pullRequest) {
    const pr = location.pullRequest;
    pills.push(
      <Pill
        key="pr"
        {...pill}
        testID="pill-pr"
        icon="GitPullRequest"
        label={pr.number !== null ? `#${pr.number}` : pr.title}
        tabular
        accessibilityLabel={pr.number !== null ? `#${pr.number} ${pr.title}` : pr.title}
        hint={hint("pr", () => pair(strings.hint.pr, pr.number !== null ? `#${pr.number} ${pr.title}` : pr.title))}
      />,
    );
  }
  const linear = linearBadge(location, card.host, props.hostId, React.useContext(LinearContext));
  if (linear) {
    const label = `${strings.openLinear}: ${linear.id}`;
    pills.push(
      <LinearPill key="linear" {...pill} icon="ExternalLink" label={linear.id} tabular
        url={linear.url} accessibilityLabel={label} hint={hint("linear", () => label)} />,
    );
  }
  if (fields.plan && props.todo && props.todo.total > 0) {
    const label = props.todo.source === "plan"
      ? language === "zh"
        ? `${props.todo.total} 项计划`
        : remotePlural(language, "taskCard.planSteps", props.todo.total, `${props.todo.total} plan ${props.todo.total === 1 ? "step" : "steps"}`)
      : language === "zh"
        ? `${props.todo.completed}/${props.todo.total} 项任务`
        : remoteText(language, "taskCard.todoProgress", `${props.todo.completed}/${props.todo.total} tasks`, { completed: props.todo.completed, total: props.todo.total });
    const todoHint = `${props.todo.source === "plan" ? (language === "zh" ? "来自计划 · " : remoteText(language, "taskCard.fromPlanPrefix", "From plan · ")) : ""}${strings.todoHint(label, todoExpanded)}`;
    pills.push(<PillButton key="todo" {...pill} icon="ListTodo" label={label} tabular testID="pill-todo" accessibilityLabel={label} accessibilityHint={todoHint} hitSlop={compact ? { top: 10, bottom: 10 } : undefined} hint={hint("todo", () => todoHint)} expanded={todoExpanded} onPress={() => {
      const next = !todoExpanded;
      if (!reducedMotion && props.animated !== false) prepareSubtaskToggle(next);
      if (props.onTodoExpandedChange) props.onTodoExpandedChange(taskKey(card), next);
      else setLocalTodoExpanded(next);
      if (next && expanded) {
        if (props.onSubtasksExpandedChange) props.onSubtasksExpandedChange(taskKey(card), false);
        else setLocalExpanded(false);
      }
    }} />);
  }
  if (layout.subtasks) {
    // Icons and counts, no words: Network (the subtask toggle's icon), then each status the children are in.
    const counts = new Map<StatusKind, number>();
    for (const child of card.children) counts.set(child.status, (counts.get(child.status) ?? 0) + 1);
    // Tinted by the status most children are in; ties go to the more urgent one.
    let dominant: StatusKind | null = null;
    for (const kind of SUBTASK_ORDER) if ((counts.get(kind) ?? 0) > (dominant ? counts.get(dominant)! : 0)) dominant = kind;
    pills.push(
      <PillButton
        key="subtasks"
        {...pill}
        testID="pill-subtasks"
        tint={dominant ? statusTint(dominant, tokens) : null}
        icon="Network"
        accessibilityLabel={subtaskSummary(card.children, language)}
        hint={hint("subtasks", () => subtaskSummary(card.children, language))}
        expanded={expanded}
        onPress={() => {
          const next = !expanded;
          if (!reducedMotion && props.animated !== false) prepareSubtaskToggle(next);
          if (props.onSubtasksExpandedChange) props.onSubtasksExpandedChange(taskKey(card), next);
          else setLocalExpanded(next);
          if (next && todoExpanded) {
            if (props.onTodoExpandedChange) props.onTodoExpandedChange(taskKey(card), false);
            else setLocalTodoExpanded(false);
          }
        }}
      >
        {SUBTASK_ORDER.filter((kind) => counts.has(kind)).map((kind) => (
          <View key={kind} style={{ flexDirection: "row", alignItems: "center", gap: 3 }} testID={`subtask-count-${kind}`}>
            <StatusIcon kind={kind} size={m.pillIcon + 2} height={Math.round(m.pillLine * scale)} theme={theme} animated={props.animated} />
            <Text style={[{ fontSize: m.pillText, lineHeight: m.pillLine, color: muted }, tabular]}>{counts.get(kind)}</Text>
          </View>
        ))}
      </PillButton>,
    );
  }
  const pillRow =
    pills.length > 0 ? (
      <View
        style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 6, marginTop: m.rowGap, zIndex: ringInPill ? ringZ : undefined }}
        testID="task-card-pills"
      >
        {pills}
      </View>
    ) : null;

  // Footer: the timer, and the hover buttons at the far right ---------------
  // Whether there is a timer and its tone do not change with the time; the text does, in `TimerText`.
  const timer = layout.timer ? cardTimer(card, props.now ?? 0, language) : null;
  // A running turn's start behind a clock, then how long it has run behind an hourglass, as the turn footer draws them;
  // a card waiting on its subtasks draws their work the same way.
  const started = timer && cardStart(card, props.now ?? 0) !== null;
  const timerColor =
    timer?.tone === "warning" ? tokens.warning : timer?.tone === "running" ? tokens.status.running : muted;
  // Stop's menu opens downwards over the blocks below, so the row holding the footer is raised while it can show.
  const footerZ = showControl || controlLeaving ? OVERLAY_ROW_Z : undefined;
  // A desktop card that can open, stop or be read keeps the footer even when
  // it has nothing else, so its buttons have a place to appear. A tablet's
  // buttons take a row of their own under it instead.
  const stopSlot = (footStop || canRead || canUnread || canOpen || canUnarchive || canArchive) && !compact && !TOUCH;
  // The footer is as tall as the hover buttons on a desktop card that can
  // show them, hovered or not, so the button sits inside it with the card's
  // own gaps above and below instead of overhanging the pills, and hovering
  // still moves nothing.
  const footHeight = stopSlot && !TOUCH ? taskControlHeight(buttonHeight, scale) : Math.round(m.footLine * scale);
  // A desktop request's answers take a row of their own under it. Its wait sits
  // on the divider; only a minimal card's search summary leaves it here, after them.
  const answerRow = layout.permission && card.permission !== null && !compact && props.permissionButtons.length > 0;
  const remoteUnarchiveBlock = remoteUnarchiveBlocked(card);
  const remoteUnarchiveHint = remoteUnarchiveBlock === "archived"
    ? strings.details.unarchiveSwitchHost
    : remoteUnarchiveBlock === "missing_workspace"
      ? strings.details.unarchiveSwitchHostGeneric
      : null;
  const unarchiveButton = (onPhone: boolean, hug = false) => (
    <CardButton
      label={strings.details.unarchive}
      look="plain"
      icon="ArchiveRestore"
      busy={unarchivePending}
      disabled={remoteUnarchiveBlock !== null || !!taskOperationIssue(card, "unarchive")}
      hint={hint("action-unarchive", () => remoteUnarchiveHint ?? strings.details.unarchive)}
      alwaysHint={remoteUnarchiveHint !== null}
      tokens={tokens}
      compact={onPhone}
      hug={hug}
      onPress={() => card.subagent ? props.onSubagentUnarchive?.(card) : pressOnHost(card.id, card, props.onUnarchive)}
      testID="task-card-unarchive"
    />
  );
  const unreadButton = (onPhone: boolean, hug = false) => (
    <CardButton
      label={strings.markUnread}
      look="unread"
      glyph={(color, size) => <UnreadIcon size={size} color={color} />}
      busy={unreadPending}
      hint={hint("action-unread", () => strings.markUnread)}
      tokens={tokens}
      compact={onPhone}
      hug={hug}
      onPress={() => props.onUnread?.(card)}
      testID="task-card-unread"
    />
  );
  const archiveChildren = card.children.filter((child) => child.kind !== "provider");
  const archiveButton = (onPhone: boolean, hug = false) => archiveChildren.length > 0 ? (
    <ArchiveSplitControl tokens={tokens} strings={strings} pending={archivePending} disabled={!!taskOperationIssue(card, "archive")}
      compact={onPhone} hug={hug} line={buttonHeight} menuOpen={archiveMenuOpen} count={archiveChildren.length} theme={theme}
      menuLeft={canOpen} hint={hint("action-archive", () => strings.details.archive)}
      onToggleMenu={() => setArchiveMenuOpen((open) => !open)} onCloseMenu={() => setArchiveMenuOpen(false)}
      onPick={(scope) => { setArchiveMenuOpen(false); archiveOnHost(card, props.onArchive, scope); }}
      closeMenuLabel={toolbarLabel("Close menu", language)} />
  ) : (
    <CardButton
      label={strings.details.archive}
      look="archive"
      icon="Archive"
      busy={archivePending}
      disabled={!!taskOperationIssue(card, "archive")}
      hint={hint("action-archive", () => strings.details.archive)}
      tokens={tokens}
      compact={onPhone}
      hug={hug}
      onPress={() => card.subagent ? props.onSubagentArchive?.(card) : archiveOnHost(card, props.onArchive)}
      testID="task-card-archive"
    />
  );
  const openParentButton = (onPhone: boolean) => (
    <CardButton
      label={strings.openParent}
      look="plain"
      icon="CornerLeftUp"
      hint={hint("action-open-parent", () => strings.openParent)}
      tokens={tokens}
      compact={onPhone}
      onPress={() => openParent(card, props.onOpen)}
      testID="task-card-open-parent"
    />
  );
  // Stop, Mark read or Archive, then "Open parent" and "Open tab" in the corner, centred on the line they sit on.
  const footControls = (line: number) => (
    <ActionRow gap={GAP} style={{ justifyContent: "flex-end", marginVertical: (Math.round(line * scale) - taskControlHeight(buttonHeight, scale)) / 2 }}>
      {footStop ? <StopControl {...stop} compact={false} line={buttonHeight} menuLeft={canOpen} /> : canRead ? <ReadControl {...read} compact={false} line={buttonHeight} /> : null}
      {canUnread ? unreadButton(false) : null}
      {canArchive ? archiveButton(false) : null}
      {canUnarchive ? unarchiveButton(false) : null}
      {canOpen && parentOpens ? openParentButton(false) : null}
      {canOpen && ownTab ? (
        <CardButton
          label={strings.openTab}
          look="neutral"
          arrow
          hint={hint("action-open", () => strings.openTab)}
          tokens={tokens}
          compact={false}
          onPress={() => openOnHost(card.id, card, props.onOpen)}
          testID="task-card-open-tab"
        />
      ) : null}
    </ActionRow>
  );
  if (parentStop) hint("stop-options", () => strings.stopOptions);
  // On a request's divider the clock says it waits: the wait shows its length alone, the hover hint says the rest.
  const dividerWait = requestSection && !minimalSummary && timer?.tone === "warning";
  const footerContent =
    timer || stopSlot || promptNote ? (
      <>
        {timer && !minimalSummary ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {started ? (
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                testID="task-card-started"
                {...hintProps(hint("started", () => startHint(card, language)))}
              >
                <View style={{ width: iconSlot, alignItems: "center" }}>
                  <Icon name="Clock" size={m.icon} color={muted} />
                </View>
                <StartText card={card} now={props.now} clock={props.clock} style={[text(m.footSize, m.footLine, muted), tabular]} />
              </View>
            ) : null}
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              testID="task-card-timer"
              {...hintProps(hint("timer", () => (dividerWait ? waitedHint : timerHint)(card, props.now ?? Date.now(), language)))}
            >
              {timer.tone === "warning" ? <Icon name="Clock" size={dividerWait ? m.icon - 2 : m.icon} color={timerColor} /> : null}
              {started ? <Icon name="Hourglass" size={m.icon} color={timerColor} /> : null}
              {dividerWait ? (
                <WaitText card={card} language={language} now={props.now} clock={props.clock} style={[text(11, m.footLine, timerColor), tabular]} />
              ) : (
                <TimerText card={card} language={language} now={props.now} clock={props.clock} style={[text(m.footSize, m.footLine, timerColor), tabular]} />
              )}
            </View>
          </View>
        ) : null}
        {promptNote ? <Text numberOfLines={1} testID="task-search-prompt-note" style={{ flexShrink: 1, fontSize: 12, lineHeight: m.footLine, color: muted }}>{promptNote}</Text> : null}
        {(showControl || controlLeaving) && !TOUCH && !requestSection ? (
          // On web the buttons appear on hover, so they float over the ring (the card's
          // fill behind it hides what it covers) instead of taking room from the
          // row: hovering must not move anything. Native shows it all the time, in flow.
          <View
            pointerEvents={controlLeaving ? "none" : "auto"}
            aria-hidden={controlLeaving || undefined}
            style={[
              {
                position: "absolute",
                left: 0,
                right: 0,
                top: (footHeight - taskControlHeight(buttonHeight, scale)) / 2,
                paddingLeft: GAP,
                // Follows the card's fill as it eases back from the hover grey.
                backgroundColor: background,
                ...webTransition,
              },
              reducedMotion ? null : controlLeaving ? stopMotion?.exit : stopMotion?.enter,
            ]}
            testID={footStop ? "task-card-stop-overlay" : canRead ? "task-card-read-overlay" : canUnarchive ? "task-card-unarchive-overlay" : canArchive ? "task-card-archive-overlay" : "task-card-open-overlay"}
          >
            {footControls(buttonHeight)}
          </View>
        ) : null}
      </>
    ) : null;
  // A request's wait shares the divider label, leaving the answer row clear.
  const dividerFoot = requestSection && !minimalSummary ? footerContent : null;
  const footer =
    footerContent && !answerRow && !dividerFoot ? (
      <View style={{ flexDirection: "row", alignItems: "center", gap: FOOT_GAP, minHeight: footHeight, marginTop: m.rowGap, zIndex: footerZ }} testID="task-card-footer">
        {footerContent}
      </View>
    ) : null;
  // A tablet's buttons always take a row of their own, at the bottom right
  // under the timer: beside the timer they ran off a narrow lane's card. A
  // request's controls take that row on every card, above its divider. Stop's
  // menu opens downwards over the blocks below, so the row is raised.
  const controlRow =
    showControl && (TOUCH || requestSection) ? (
      <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: m.rowGap, zIndex: OVERLAY_ROW_Z }} testID="task-card-control-row">
        {footControls(buttonHeight)}
      </View>
    ) : null;

  // Lane blocks ------------------------------------------------------------
  const iconCell: ViewStyle = { width: iconSlot, height: Math.round(m.blockLine * scale), alignItems: "center", justifyContent: "center" };
  // The reset time and the next step read the same instant; `now` only tells today from another day.
  const errorNow = props.now ?? Date.now();
  const failureAction = card.error && !card.stoppedManually ? errorAction(card.error, language, cardErrorReset(card.error, errorNow) !== null) : null;
  const failureColor = failed || (!card.stoppedManually && /^\s*api error\b/i.test(card.error ?? "")) ? tokens.danger : muted;
  const failure = layout.failure && (!errorDismissed || card.stoppedManually) ? (
    <View
      style={[
        block,
        topRule(failed ? look.failedBorder : look.border),
        { flexDirection: "row", alignItems: "flex-start", gap: GAP },
      ]}
      testID="task-card-reason"
    >
      <View style={iconCell}>
        {card.stoppedManually && !failed ? (
          <StoppedMark size={m.iconBox} color={muted} />
        ) : (
          <Icon name="CircleX" size={m.icon} color={failureColor} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        {/* Three lines at most: the details keep the whole error. */}
        <Text numberOfLines={3} style={text(m.blockSize, m.blockLine, failureColor)}>{formatCardError(card.error!, card.errorProvider ?? card.provider, language, errorNow)}</Text>
        {failureAction ? <Text testID="task-card-error-action" style={[text(m.blockSize, m.blockLine, muted), { marginTop: 4 }]}>{failureAction}</Text> : null}
      </View>
      {/* Dismissals are this plugin's server's, which knows its own host's agents only. */}
      {ownsBoard() && !card.stoppedManually && !card.subagent && !remoteCard(card) ? (
        // The cross sits with the error text. The phone keeps a 44 target through hit slop.
        <ErrorDismissButton label={strings.dismissTaskError} size={taskControlHeight(compact ? 36 : 24, scale)} hitSlop={compact ? 4 : 8} iconSize={m.icon} color={failureColor} background={background} tokens={tokens} onPress={(event) => {
          event.stopPropagation();
          void dismissError().catch((error: unknown) => toast.error(`${strings.dismissTaskErrorFailed}: ${error instanceof Error ? error.message : String(error)}`));
        }} />
      ) : null}
    </View>
  ) : null;

  const permission = card.permission;
  const asksQuestion = permission?.kind === "question" || permission?.kind === "other";
  const compactRequest = compact && requestSection;
  const permissionSummary = permission ? summaryBeyondTitle(permission.title, permission.summary) : null;
  // Answers only their words tell apart stack when they do not fit side by side.
  const stackAnswers = props.permissionButtons.some((button) => !button.answers && keepsAnswerLabel(button, props.permissionButtons));
  const inlineQuestion = card.lane === "needs_input" && props.permissionButtons.length === 3 && props.permissionButtons[2]?.kind === "question";
  const answerGroups: PermissionButton[][] = [];
  for (const button of props.permissionButtons) {
    const previous = answerGroups.at(-1);
    if (card.lane !== "needs_input" || inlineQuestion || (button.kind !== "question" && previous && previous.length < 2 && previous[0]?.kind !== "question")) {
      if (previous) previous.push(button);
      else answerGroups.push([button]);
    } else answerGroups.push([button]);
  }
  const answerActions = (onPhone: boolean) => {
    const id = onPhone ? "task-card-question-actions" : "task-card-answer-actions";
    const style: ViewStyle | undefined = onPhone ? undefined : { width: "auto", flexGrow: 1, flexShrink: 1, flexBasis: 0 };
    const renderRow = (buttons: PermissionButton[]) => (
      <ActionRow key={buttons[0]!.key} gap={GAP} stack={stackAnswers} stackFull={card.lane === "needs_input"} fill={card.lane === "needs_input"} splitLast={inlineQuestion} testID={answerGroups.length === 1 ? id : undefined} style={answerGroups.length === 1 ? style : undefined}>
        {buttons.map((button) => (
          <ActionButton key={button.key} button={button} tokens={tokens} compact={onPhone} keepLabel={card.lane === "needs_input" || keepsAnswerLabel(button, props.permissionButtons)} wrapOption={card.lane === "needs_input"}
            disabled={button.kind === "respond" && !!taskOperationIssue(card, "permission")}
            hint={hint(`action-permission-${button.key}`, () => button.label)}
            onPress={() => props.onPermission?.(card, button)} />
        ))}
      </ActionRow>
    );
    if (answerGroups.length === 1) return renderRow(answerGroups[0]!);
    return <View testID={id} style={[{ width: "100%", gap: GAP }, style]}>{answerGroups.map(renderRow)}</View>;
  };
  const permissionBlock =
    layout.permission && permission ? (
      // The divider replaces the block's rule. As much room above and below it
      // as any block keeps around its rule (the block's gap adds 8 below).
      <View style={[block, { paddingTop: 0, marginTop: m.rowGap, gap: 8, zIndex: answerRow ? footerZ : undefined }]} testID="task-card-permission">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: m.rowGap - 8 }} testID="task-card-question-divider">
          <View style={{ flex: 1, ...(WEB ? { height: 1, transform: [{ scaleY: BUTTON_LINE }], transformOrigin: "center" } : { height: BUTTON_LINE }), backgroundColor: mixBorder(look.border, tokens.status.warning, 0.12) }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
            <Text numberOfLines={1} ellipsizeMode="tail" style={[text(11, 16, tokens.status.warning, "600"), { flexShrink: 1 }]}>{requestDividerLabel(permission.kind, strings)}</Text>
            {dividerWait ? <Text style={text(11, 16, tokens.status.warning)}>·</Text> : null}
            {dividerFoot ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: FOOT_GAP, flexShrink: 0, paddingRight: 1 }} testID="task-card-footer">
                {dividerFoot}
              </View>
            ) : null}
          </View>
          <View style={{ flex: 1, ...(WEB ? { height: 1, transform: [{ scaleY: BUTTON_LINE }], transformOrigin: "center" } : { height: BUTTON_LINE }), backgroundColor: mixBorder(look.border, tokens.status.warning, 0.12) }} />
        </View>
        {/* The divider names the request, so its text starts at the card's edge, over its answers. */}
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: GAP }}>
          <Text numberOfLines={2} {...hintProps(asksQuestion ? hint("permission-question", () => [permission.title, permissionSummary].filter(Boolean).join(" · ")) : undefined)} style={[text(asksQuestion ? F.base : m.blockSize, asksQuestion ? HOST_LINE.base : m.blockLine, tokens.foreground), questionSection ? { fontSize: m.titleSize, lineHeight: m.titleLine } : null, { flex: 1, minWidth: 0 }]}>
            <Text style={{ fontWeight: asksQuestion ? "500" : "600" }}>{requestTitle(permission, strings)}</Text>
            {permissionSummary ? <Text style={{ color: muted }}> · </Text> : null}
            {permissionSummary}
          </Text>
          {permission.remaining > 0 ? (
            <Text style={[text(m.blockSize - 1, m.blockLine, muted), tabular]}>{strings.more(permission.remaining)}</Text>
          ) : null}
          {permission.body ? (
            <PlanViewButton tokens={tokens} language={language} lineHeight={m.blockLine} onPress={() => setPlanOpen(permission.requestId)} testID="task-card-view-plan" />
          ) : null}
        </View>
        {compactRequest && props.permissionButtons.length > 0 ? (
          answerActions(true)
        ) : null}
        {answerRow ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: GAP }} testID="task-card-answer-row">
            {answerActions(false)}
            {footerContent && !dividerFoot ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: FOOT_GAP, minHeight: footHeight, marginLeft: "auto" }} testID="task-card-footer">
                {footerContent}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    ) : null;

  // Extend the clip and scroller together, then restore the row inset inside the scroller.
  const rightBleed = m.padH - 1;
  const todoRowHeight = props.todo && props.todo.items.length > VISIBLE_ROWS ? scrollingTodoHeight(compact, scale, fontScale) : undefined;
  const todoList = fields.plan && props.todo?.items.length ? (
    <SubtaskPanel expanded={todoExpanded} animated={props.animated} rightBleed={todoRowHeight ? rightBleed : undefined} testID="task-card-todo-panel">
      <CardListSection testID="task-card-todo" scrollTestID="task-card-todo-scroll" rowHeight={todoRowHeight} rightBleed={rightBleed} count={props.todo.items.length} background={background} style={[{ marginTop: 8, paddingTop: 4 }, topRule(sectionBorder)]}>
        {props.todo.items.map((item, index) => <TodoRow key={item.id ?? index} item={item} last={index === props.todo!.items.length - 1} compact={compact} theme={theme} tokens={tokens} background={background} animated={props.animated} />)}
      </CardListSection>
    </SubtaskPanel>
  ) : null;

  const mixedChildren = card.children.some((child) => !subtaskFinished(child));
  const rowHeight = card.children.length > VISIBLE_ROWS ? scrollingSubtaskHeight(compact || TOUCH, scale, fontScale) : undefined;
  const subtaskList =
    layout.subtasks ? (
      <SubtaskPanel expanded={expanded} animated={props.animated} rightBleed={rowHeight ? rightBleed : undefined}>
        <CardListSection testID="task-card-subtasks" scrollTestID="task-card-subtasks-scroll" rowHeight={rowHeight} rightBleed={rightBleed} count={card.children.length} background={background} style={[block, { paddingTop: m.rowGap - 4 }, topRule(failed ? look.failedBorder : sectionBorder)]}>
          {card.children.map((child) => (
            <SubtaskRow
              key={`${child.kind ?? "agent"}:${child.id}`}
              child={child}
              titleUpdates={child.kind === "provider" ? undefined : props.titleUpdates}
              theme={theme}
              tokens={tokens}
              touch={compact || TOUCH}
              minHeight={rowHeight}
              muted={mixedChildren && child.status === "done"}
              openLabel={child.kind === "provider" ? strings.openParentTab : strings.openInWorkspace}
              accessibilityLabel={`${child.title} ${strings.status[child.status]}`}
              statusHint={hint(`child-${child.id}`, () =>
                lines(pair(strings.hint.status, strings.status[child.status]), child.kind === "provider" && strings.subagent),
              )}
              openHint={child.kind === "provider" ? hint("child-parent-tab", () => lines(strings.openParentTab, strings.subagent)) : hint("child-open", () => strings.openInWorkspace)}
              backdrop={background}
              animated={props.animated}
              language={language}
              now={props.now}
              clock={props.clock}
              onPress={() => revealOnHost(child.id, card, props.onReveal, card.id, child.kind === "provider" ? card.id : undefined)}
              onOpen={props.onOpen ? () => openOnHost(child.kind === "provider" ? card.id : child.id, card, props.onOpen) : undefined}
            />
          ))}
        </CardListSection>
      </SubtaskPanel>
    ) : null;

  // Phone action bar -------------------------------------------------------
  // A request's answers sit under its divider (`task-card-question-actions`),
  // so this bar only holds the task's own controls.
  const buttons = compact && layout.permission ? props.permissionButtons : [];
  // "Answer" already opens the tab, so it stands in for "Open tab". As in the
  // details sheet's bar, "Open tab" sits last, at the right, taking the room
  // Stop or Mark read leaves.
  const openTab = compact && !!props.onOpen && (ownTab || parentOpens) && !buttons.some((button) => button.kind === "open");
  // Stop is as wide as its label beside a button that opens the tab ("Open tab" or "Answer").
  const stopHugs = openTab || buttons.some((button) => button.kind === "open");
  const actionBar =
    compact && (openTab || canStop || canRead || canUnread || canUnarchive || canArchive) ? (
      // One row: no flexWrap, whose Yoga layout left a phantom second row's
      // height under the buttons on Android.
      <ActionRow style={{ marginTop: m.rowGap, zIndex: OVERLAY_ROW_Z }} testID="task-card-actions">
        {/* Over a request's section, Stop's menu keeps its alignment to Stop's right edge, as on a question's card. */}
        {canStop ? <StopControl {...stop} compact hug={stopHugs} line={buttonHeight} menuLeft={openTab && buttons.length === 0} /> : null}
        {canRead ? <ReadControl {...read} compact hug={openTab} line={buttonHeight} /> : null}
        {canUnread ? unreadButton(true, openTab) : null}
        {canArchive ? archiveButton(true, openTab) : null}
        {canUnarchive ? unarchiveButton(true, openTab) : null}
        {openTab && parentOpens ? openParentButton(true) : null}
        {openTab && ownTab ? (
          <CardButton
            label={strings.openTab}
            look="neutral"
            arrow
            hint={hint("action-open", () => strings.openTab)}
            tokens={tokens}
            compact
            onPress={() => openOnHost(card.id, card, props.onOpen)}
            testID="task-card-open-tab"
          />
        ) : null}
      </ActionRow>
    ) : null;


  const pressBody = props.onSelect
    ? (event?: GestureResponderEvent) => {
        // On web the press is the DOM click. The document's listener takes a
        // double click's second click, so a later one (a triple click) changes
        // nothing here; Enter on a focused card counts 0 and only chooses it.
        const clicks = (event?.nativeEvent as { detail?: number } | undefined)?.detail ?? 0;
        if (WEB && clicks >= 2) return;
        // The host and the tab to open are taken from this card: by the second click it may have left the board.
        const open = props.onOpen;
        if (WEB && clicks === 1 && open) armDoubleClick(card.id, () => openOnHost(card.id, card, open));
        props.onSelect?.(card);
      }
    : props.onOpen
      ? () => openOnHost(card.id, card, props.onOpen)
      : undefined;

  const hiddenHitsRow = hasHiddenHits && !minimalSummary ? <SearchHitSummary hits={searchHits} query={query} tokens={tokens} theme={theme} language={language} phone={compact} minimal={false} onOpenChange={setSearchOpen} promptNote={promptNote} onRetry={props.searchPrompt?.state === "error" && !props.searchPrompt.unavailable && !searchPromptUnavailable && props.onSearchPromptRetry ? () => props.onSearchPromptRetry?.(card) : undefined} /> : null;
  const cornerLayer = (issue && hit !== null) || cornerMark ? (
    <>
      {issue && hit !== null ? (
        <AvailabilityCorner
          issue={issue}
          language={language}
          theme={theme}
          tokens={tokens}
          hit={hit}
          onOpenChange={setCornerOpen}
        />
      ) : null}
      {cornerMark ? <CornerMark color={cornerMark} inset={corner.dot} /> : null}
    </>
  ) : null;
  const headRows = (
    <>
      {metaRow}
      {titleRow}
      {titleUpdate.state === "error" ? <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4, gap: 8 }}>
        <Text accessibilityRole="alert" numberOfLines={3} testID="task-title-update-error" style={[text(F.sm, HOST_LINE.sm, tokens.danger), { flex: 1 }]}>{strings.autoTitleFailed(titleUpdate.error)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={strings.dismissTitleError} hitSlop={8} style={{ minWidth: taskControlHeight(compact ? 44 : 28, scale), minHeight: taskControlHeight(compact ? 44 : 28, scale), alignItems: "center", justifyContent: "center" }} onPress={() => props.titleUpdates?.dismiss(card.id)}><Icon name="X" size={16} color={tokens.foregroundMuted} /></Pressable>
      </View> : null}
    </>
  );
  const footRow = minimalSummary ? <View style={{ marginTop: m.rowGap, minHeight: footHeight, zIndex: footerZ, flexDirection: "row", alignItems: "center" }}><SearchHitSummary hits={searchHits} query={query} tokens={tokens} theme={theme} language={language} phone={compact} minimal rowHeight={footHeight} onOpenChange={setSearchOpen} promptNote={promptNote} onRetry={props.searchPrompt?.state === "error" && !props.searchPrompt.unavailable && !searchPromptUnavailable && props.onSearchPromptRetry ? () => props.onSearchPromptRetry?.(card) : undefined} />{footerContent}</View> : footer;
  // Below the title, in order. Each starts `m.rowGap` under the row above it,
  // except the search summary's 6 pt rule (`SearchHitSummary`).
  // A request's controls come before its section; any other card ends with them.
  const tailList = [pillRow, footRow, controlRow, compactRequest ? actionBar : null, permissionBlock, failure, todoList, subtaskList, compactRequest ? null : actionBar, hiddenHitsRow];
  const firstTail = tailList.find((row) => row !== null);
  // A ticket with nothing below its title: an empty stub, one row gap tall,
  // takes the first row's place, so the notches, the rule and the tail's
  // rounded corners sit as on any other ticket.
  const stub = scheduled && firstTail === undefined ? <View style={{ height: m.rowGap }} testID="task-card-ticket-stub" /> : null;
  const tailRows = (
    <>
      {pillRow}
      {footRow}
      {controlRow}
      {compactRequest ? actionBar : null}
      {permissionBlock}
      {failure}
      {todoList}
      {subtaskList}
      {compactRequest ? null : actionBar}
      {hiddenHitsRow}
      {stub}
    </>
  );
  // The notches sit halfway down the gap between the title and the first row below.
  const ticketFrame = { padH: m.padH, padTop: m.padTop, padBottom: m.padBottom, offset: Math.round((firstTail === hiddenHitsRow ? SEARCH_SUMMARY_GAP : m.rowGap) / 2) };
  const ticketLook: TicketLook = {
    radius: CARD_RADIUS,
    background,
    borderColor,
    borderWidth,
    dashed,
    shadow,
    notchFocus: focusRing ? `inset ${focusRing}` : undefined,
    rule: props.highlighted || props.current || failed ? borderColor : look.ticketRule,
  };
  // A ticket's sections paint its surface; the card itself only lays the rows out.
  const rootStyle = scheduled ? [cardStyle, { backgroundColor: "transparent", borderColor: "transparent", boxShadow: "none" } as ViewStyle] : cardStyle;

  return (
    <>
      <Pressable
        {...CONTAINER_ROLE}
        nativeID={props.focusId}
        {...(Platform.OS === "web" ? { dataSet: { bctaskcard: card.id, bctaskhost: hostKeyOf(card) ?? "", bctasksubparent: card.subagent ? card.parent?.id ?? "" : "" } } : null)}
        accessibilityLabel={card.title}
        accessibilityHint={[waiting, card.subagent ? strings.subagentCard : null, query && searchHits.length ? `${strings.searchHits.count(searchHits.length, query)}: ${searchHits.map((hit) => `${strings.searchHits.fields[hit.field]}: ${hit.snippet}`).join("; ")}` : null].filter(Boolean).join(". ") || undefined}
        onPress={cardPress.guard(pressBody)}
        onPressIn={cardPress.onPressIn}
        onPressOut={cardPress.onPressOut}
        onTouchStart={cardPress.onTouchStart}
        onTouchMove={cardPress.onTouchMove}
        onTouchEnd={cardPress.onTouchEnd}
        onTouchCancel={cardPress.onTouchCancel}
        onLongPress={cardPress.guard(longPress)}
        delayLongPress={LONG_PRESS_MS}
        ref={rootRef}
        {...(WEB ? null : hoverProps)}
        style={rootStyle}
        testID={`task-card-${card.id}`}
      >
        {scheduled ? (
          <>
            {/* Raised over the tail while a hint or the ring's card opens over it. */}
            <View style={{ zIndex: ringOpen || cornerOpen ? OVERLAY_ROW_Z + 3 : undefined }} testID="task-card-ticket-upper">
              <TicketHead look={ticketLook} frame={ticketFrame} fold={fold ? { size: corner.fold, color: fold } : null} />
              {cornerLayer ? (
                // On the card's padding box, as the corner sits on a whole card.
                <View pointerEvents="box-none" style={{ position: "absolute", top: -m.padTop, left: -m.padH, right: -m.padH, bottom: 0, zIndex: OVERLAY_ROW_Z + 2 }}>
                  {cornerLayer}
                </View>
              ) : null}
              {headRows}
            </View>
            <View testID="task-card-ticket-lower">
              <TicketTail look={ticketLook} frame={ticketFrame} />
              {tailRows}
            </View>
          </>
        ) : (
          <>
            {fold ? <CutCardSurface size={corner.fold} radius={CARD_RADIUS} background={background} borderColor={borderColor} borderWidth={borderWidth} dashed={dashed} shadow={shadow} fold={fold} /> : null}
            {cornerLayer}
            {headRows}
            {tailRows}
          </>
        )}
        {WEB ? <CardHints root={rootRef} texts={hintTexts} theme={theme} color={tokens.foreground} /> : null}
      </Pressable>
      {planOpen !== null && planOpen === permission?.requestId && permission.body ? (
        <TaskPlanDialog text={permission.body} theme={theme} language={language} touch={compact || TOUCH} onClose={() => setPlanOpen(null)} />
      ) : null}
      {menuAt ? (
        <CardContextMenu
          point={menuAt === "touch" ? null : menuAt}
          shortcut={menuAt === "touch" ? undefined : menuAt.shortcut}
          card={card}
          strings={strings}
          theme={theme}
          actions={{
            autoTitle: props.titleUpdates ? () => props.titleUpdates?.start(card.id) : undefined,
            autoTitlePending: updatingTitle,
            open: props.onOpen && ownTab ? () => openOnHost(card.id, card, props.onOpen) : undefined,
            openParent: parentOpens ? () => openParent(card, props.onOpen) : undefined,
            revealParent: card.parent ? () => revealOnHost(card.parent!.id, card, props.onReveal) : undefined,
            // Stop asks in a dialog first: there is no button to arm.
            stop: canStop && props.stopPhase !== "stopping"
              ? (withChildren) => {
                  setStopAll(withChildren);
                  props.onStop?.(card, { withChildren, dialog: true });
                }
              : undefined,
            children: parentStop ? activeChildren : 0,
            childrenOnly,
            stopAllLeading: <StopTreeGlyph tokens={tokens} color={tokens.danger} />,
            readChildren: props.onRead && props.readableChild ? { resolve: props.readableChild, press: props.onRead } : undefined,
            read: canRead && !readPending ? () => props.onRead?.(card) : undefined,
            unread: canUnread && !unreadPending ? () => props.onUnread?.(card) : undefined,
            unarchive: canUnarchive && remoteUnarchiveBlock === null && !unarchivePending ? () => card.subagent ? props.onSubagentUnarchive?.(card) : pressOnHost(card.id, card, props.onUnarchive) : undefined,
            archive: canArchive && !archivePending ? () => card.subagent ? props.onSubagentArchive?.(card) : archiveOnHost(card, props.onArchive) : undefined,
            filters: props.onFilter && props.filterState ? { state: props.filterState(card), select: (by) => props.onFilter?.(card, by) } : undefined,
          }}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  );
}


// --- Pills ------------------------------------------------------------------

interface PillProps {
  tokens: TaskTokens;
  compact: boolean;
  style?: StyleProp<ViewStyle>;
  /** The pill's text; a pill of icons and counts passes children instead. */
  label?: string;
  searchQuery?: string;
  /** A Lucide icon before the text. */
  icon?: string;
  /** Any other leading mark (the agent's brand, a label's tag). */
  lead?: ReactNode;
  /** No fill, only the neutral hairline: the card shows through (the label pills). */
  clear?: boolean;
  /** Text and icon colour; muted by default. */
  color?: string;
  /** The data colour the pill is tinted with (label, status); null or absent for the neutral pill. */
  tint?: string | null;
  /** A borderless filled pill (the agent pills): its fill, label and icon colours. */
  solid?: AgentPillColors;
  tabular?: boolean;
  /** The label in monospace, a size down (a branch name). */
  mono?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  hitSlop?: { top: number; bottom: number };
  /** The key of its hover hint (`CardHints`). */
  hint?: string;
  testID?: string;
  children?: ReactNode;
  /** The card's language, for a copy pill's accessibility hint. */
  language?: TasksLanguage;
  /**
   * A press copies `text`; `toast` names the copy as a toolbar button would
   * ("Copy branch name"), so the toast says what was copied.
   */
  copy?: { text: string; toast: string };
  /** The card's own long press, kept on a pill that takes the touch. */
  onLongPress?(event: GestureResponderEvent): void;
}

/**
 * The host pill on the all-hosts board, at the meta row's right end: the
 * host's name in its identity colour, a stronger tint than an agent pill's so
 * the host reads first. An offline host's is outlined and muted, and says so.
 */
/** Widest a host pill gets before its name truncates. */
const HOST_PILL_MAX = { desktop: 150, phone: 200 } as const;

/**
 * The card's host, drawn as Paseo draws the host's badge (`host-badges.ts`):
 * its icon and name, its icon alone, or nothing, in its colour. An offline
 * host's pill is outlined and muted, and says so in words.
 */
function HostPill(props: Pick<PillProps, "tokens" | "compact" | "language" | "copy" | "onLongPress" | "hint"> & {
  host: TaskHost;
  strings: ReturnType<typeof cardStrings>;
}) {
  const { host, tokens, compact } = props;
  const scale = useTasksFontScale();
  const badge = host.badge ?? DEFAULT_HOST_BADGE;
  if (badge.display === "hidden") return null;
  const m = compact ? PHONE : DESKTOP;
  const colors = host.online ? hostPillColors(tokens, badge.color) : null;
  const color = colors?.text ?? tokens.foregroundMuted;
  const named = badge.display === "name";
  return (
    <Pill
      tokens={tokens}
      compact={compact}
      language={props.language}
      copy={props.copy}
      onLongPress={props.onLongPress}
      hint={props.hint}
      solid={colors ?? undefined}
      clear={!host.online}
      style={[
        { flexShrink: 0, marginLeft: GAP, maxWidth: (compact ? HOST_PILL_MAX.phone : HOST_PILL_MAX.desktop) * scale },
        named || !host.online ? null : { justifyContent: "center", paddingHorizontal: 0 },
      ]}
      accessibilityLabel={host.online ? host.label : `${host.label} ${props.strings.hostOffline}`}
      testID="task-card-host"
    >
      <Icon name={badge.glyph} size={m.pillIcon} color={colors?.icon ?? color} />
      {named ? (
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ fontSize: m.pillText, lineHeight: m.pillLine, color, fontWeight: host.online ? "500" : "400", flexShrink: 1, minWidth: 0 }}>
          {host.label}
        </Text>
      ) : null}
      {host.online ? null : (
        <Text numberOfLines={1} style={{ fontSize: m.pillText, lineHeight: m.pillLine, color, flexShrink: 0 }} testID="task-card-host-offline">
          {props.strings.hostOffline}
        </Text>
      )}
    </Pill>
  );
}

/**
 * Linear's property pill, 20 high (24 on a phone), fully rounded, with a
 * hairline; filled with a light tint of its data colour, or neutral grey.
 */
export function pillStyle(tokens: TaskTokens, compact: boolean, tint: string | null = null, solid?: AgentPillColors, scale = 1): ViewStyle {
  const m = compact ? PHONE : DESKTOP;
  const colors = solid ? { background: solid.background, border: "transparent" } : pillTint(tokens, tint);
  return {
    height: taskControlHeight(m.pillHeight, scale),
    minWidth: taskControlHeight(m.pillHeight, scale),
    maxWidth: "100%",
    borderRadius: taskControlHeight(m.pillHeight, scale) / 2,
    borderWidth: solid ? 0 : StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: m.pillPad,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: m.pillGap,
  };
}

/** A pill's lifted line: a neutral outline steps to `borderStrong`; a tinted or solid one keeps its colour. */
function pillLift(props: PillProps, lift: SurfaceLift): ViewStyle {
  return liftStyle(props.tokens, lift, props.solid ? { hued: true } : { border: pillTint(props.tokens, props.tint ?? null).border, hued: !!props.tint });
}

function PillContent(props: PillProps) {
  const [width, setWidth] = useState(0);
  const shiftsMatch = props.mono || props.icon === "Folder";
  const label = props.label !== undefined && props.icon === "FolderOpen" && props.searchQuery ? searchSnippet(props.label, props.searchQuery, "path") : props.label;
  const m = props.compact ? PHONE : DESKTOP;
  const color = props.solid?.text ?? props.color ?? props.tokens.foregroundMuted;
  return (
    <>
      {props.lead ?? null}
      {props.icon ? <Icon name={props.icon} size={m.pillIcon} color={props.solid?.icon ?? color} /> : null}
      {label !== undefined ? (
        <Text
          numberOfLines={1}
          onLayout={props.searchQuery && shiftsMatch ? (event) => setWidth(event.nativeEvent.layout.width) : undefined}
          style={[
          { fontSize: m.pillText, lineHeight: m.pillLine, color, flexShrink: 1, fontWeight: props.solid ? "500" : "400" },
          props.tabular ? tabular : null,
          props.mono ? { fontFamily: TASK_MONO } : null,
        ]}
        >
          {highlightText(shiftsMatch && props.searchQuery ? searchBranch(label, props.searchQuery, width ? Math.floor(width / (m.pillText * 0.65)) : 32) : label, props.searchQuery ?? "", props.tokens.isDark, props.icon === "GitBranch")}
        </Text>
      ) : null}
      {props.children}
    </>
  );
}

function Pill(props: PillProps) {
  const scale = useTasksFontScale();
  if (props.copy) return <CopyPill {...props} copy={props.copy} />;
  return (
    <View
      style={[pillStyle(props.tokens, props.compact, props.tint ?? null, props.solid, scale), props.clear ? { backgroundColor: "transparent" } : null, props.style]}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      {...hintProps(props.hint)}
    >
      <PillContent {...props} />
    </View>
  );
}

/**
 * A pill whose press copies what it shows (model, branch, folder, path). It
 * keeps its fill and follows the lift (`surfaceLift`); a finger covers it, so
 * a finger press shows nothing. The host's toast confirms the copy. The press stays
 * on the pill, so the card behind it is not chosen or opened.
 */
function CopyPill(props: PillProps & { copy: NonNullable<PillProps["copy"]> }) {
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  const { copy } = useCopy();
  const base = pillStyle(props.tokens, props.compact, props.tint ?? null, props.solid, scale);
  const { text, toast } = props.copy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={toolbarLabel(toast, props.language ?? "en")}
      onPress={() => void copy(text, { label: toast, feedback: "toast" })}
      onLongPress={props.onLongPress}
      delayLongPress={LONG_PRESS_MS}
      {...hoverProps}
      {...hintProps(props.hint)}
      testID={props.testID}
      style={({ pressed }) => {
        const lift = surfaceLift(hovered, pressed);
        return [
          base,
          props.clear ? { backgroundColor: "transparent" } : null,
          props.style,
          pillLift(props, lift),
          scaleStyle(lift.scale),
          webTransition,
        ];
      }}
    >
      <PillContent {...props} />
    </Pressable>
  );
}

/** Own Enter and Space directly instead of also triggering RN Web's parent PressResponder. */
function LinearPill(props: PillProps & { url: string }) {
  const [focusVisible, setFocusVisible] = useState(false);
  const base = pillStyle(props.tokens, props.compact, null, undefined, useTasksFontScale());
  const common = { testID: "pill-linear", accessibilityLabel: props.accessibilityLabel, ...hintProps(props.hint) };
  const content = <PillContent {...props} color={props.tokens.foreground} />;
  if (!WEB) {
    return (
      <Pressable {...common} accessibilityRole="link" hitSlop={3}
        style={({ pressed }) => [base, pressed && { opacity: 0.6 }]}
        delayLongPress={LONG_PRESS_MS}
        onLongPress={(event) => event.stopPropagation()}
        onPress={(event) => { event.stopPropagation(); openLink(props.url); }}>
        {content}
      </Pressable>
    );
  }
  const web = {
    onClick(event: React.MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      openLink(props.url);
    },
    onKeyDown(event: React.KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) openLink(props.url);
    },
    onKeyUp(event: React.KeyboardEvent) {
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    },
  };
  return (
    <View {...common} {...web} role="link" tabIndex={0} onStartShouldSetResponder={() => true}
      onFocus={(event) => {
        const target = event.target as unknown as { matches?: (selector: string) => boolean };
        setFocusVisible(!target?.matches || target.matches(":focus-visible"));
      }}
      onBlur={() => setFocusVisible(false)}
      style={[base, { cursor: "pointer" }, focusVisible ? {
        outlineStyle: "solid", outlineWidth: 1, outlineColor: props.tokens.foregroundMuted, outlineOffset: 2,
      } as ViewStyle : null]}>
      {content}
    </View>
  );
}

function PillButton(props: PillProps & { expanded: boolean; onPress(): void }) {
  const [focusVisible, setFocusVisible] = useState(false);
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ expanded: props.expanded }}
      accessibilityHint={props.accessibilityHint}
      hitSlop={props.hitSlop}
      onFocus={(event) => {
        const target = event.target as unknown as { matches?: (selector: string) => boolean };
        if (WEB && (!target?.matches || target.matches(":focus-visible"))) setFocusVisible(true);
      }}
      onBlur={() => setFocusVisible(false)}
      onPress={props.onPress}
      {...hoverProps}
      {...hintProps(props.hint)}
      testID={props.testID}
      style={({ pressed }) => {
        const lift = surfaceLift(hovered, pressed);
        return [
          pillStyle(props.tokens, props.compact, props.tint ?? null, undefined, scale),
          props.expanded ? { backgroundColor: mix(pillTint(props.tokens, props.tint ?? null).background, props.tokens.foreground, 0.06) } : null,
          pillLift(props, lift),
          scaleStyle(lift.scale),
          webTransition,
          WEB && focusVisible ? { outlineStyle: "solid", outlineWidth: 1, outlineColor: props.tokens.foregroundMuted, outlineOffset: 2 } as ViewStyle : null,
        ];
      }}
    >
      <PillContent {...props} color={hovered ? props.tokens.foreground : props.color} />
    </Pressable>
  );
}

function GitStatus(props: {
  git: NonNullable<TaskCard["location"]["git"]>;
  tokens: TaskTokens;
  size: number;
  line: number;
}) {
  const { git, tokens } = props;
  const hasArrows = git.ahead !== null || git.behind !== null;
  if (!git.dirty && !hasArrows) return null;
  return (
    <>
      {git.dirty ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens.warning }} /> : null}
      {hasArrows ? (
        <Text style={[{ fontSize: props.size, lineHeight: props.line, color: tokens.foregroundMuted }, tabular]}>
          {git.ahead !== null ? <Text style={{ color: git.ahead > 0 ? tokens.success : tokens.foregroundMuted }}>{`↑${git.ahead}`}</Text> : null}
          {git.ahead !== null && git.behind !== null ? " " : null}
          {git.behind !== null ? <Text style={{ color: git.behind > 0 ? tokens.warning : tokens.foregroundMuted }}>{`↓${git.behind}`}</Text> : null}
        </Text>
      ) : null}
    </>
  );
}

// --- Context ------------------------------------------------------------------

/**
 * How far the context ring moves right of the padding, so its centre is as
 * far in from the card's right edge as down from its top: on the corner's
 * diagonal, where the subtask dot sits (`MARK_DOT`). The padding alone
 * leaves a meta-row ring 1 pt left of it at the default size.
 */
export function ringNudge(m: Pick<Metrics, "padH" | "padTop">, line: number, scale: number): number {
  return m.padH + CONTEXT_RING_BITMAPS.card.size / 2 - (m.padTop + Math.round(line * scale) / 2);
}

/** The folded flap's fill: the card's fill this far towards the foreground. */
export const FOLD_TINT = { light: 0.06, dark: 0.09 } as const;
/**
 * The fold, the subtask dot and the context ring sit on the top-right
 * corner's diagonal, measured along it from the card's outer corner, as the
 * fold is drawn; the ring and the dot sit `border` further in. A
 * fold of `size` creases at size / sqrt 2; its flap's tip, keeping the card's
 * radius, reaches (size - radius) * sqrt 2 + radius. The dot sits midway
 * across the flap, and the flap is as large as leaves the same room on both
 * sides of the dot as between its tip and the ring's outer edge: 15 pt on a
 * desktop card at the default size, 17 on a phone's. Both follow the meta
 * row's ring, where a subtask's ring always is, so a card's fold and dot are
 * the same with or without a ring, and the dot does not move when the corner
 * folds. A ring on the title row is centred on that row, further along the
 * diagonal.
 */
export function cornerLayout(m: Pick<Metrics, "padTop" | "metaLine">, scale: number, border: number): { fold: number; dot: number } {
  const ringEdge = (m.padTop + Math.round(m.metaLine * scale) / 2 + border) * Math.SQRT2 - CONTEXT_RING_BITMAPS.card.size / 2;
  // Room on the flap: tip - crease - dot = size / sqrt 2 - lift - dot, halved on each side;
  // room to the ring: ringEdge - tip. Equal when size * 5 / (2 sqrt 2) = ringEdge + 1.5 * lift + dot / 2.
  const lift = CARD_RADIUS * (Math.SQRT2 - 1);
  const fold = Math.round(((ringEdge + 1.5 * lift + MARK_DOT.size / 2) * 2 * Math.SQRT2) / 5);
  const crease = fold / Math.SQRT2;
  const tip = fold * Math.SQRT2 - lift;
  return { fold, dot: (crease + tip) / 2 / Math.SQRT2 - border };
}

/** The warning hint's target, to 1 pt short of the context ring on `line`, so the ring keeps its own hover. */
export function warningHit(m: Pick<Metrics, "padTop">, line: number, scale: number): number {
  const ringEdge = (m.padTop + Math.round(line * scale) / 2) * Math.SQRT2 - CONTEXT_RING_BITMAPS.card.size / 2;
  return Math.floor((ringEdge - 1) * Math.SQRT2);
}

/**
 * The host composer's context ring, at the card's top right; on desktop a
 * hover shows the host's context details in a small card below it. The card floats
 * (absolutely positioned), so showing it moves nothing.
 */
function ContextMeter(props: {
  tokens: TaskTokens;
  strings: ReturnType<typeof cardStrings>;
  compact: boolean;
  line: number;
  nudge: number;
  inPill?: boolean;
  context: NonNullable<TaskCard["context"]>;
  ratio: number;
  cost: number | null;
  theme: PluginTheme;
  onOpenChange(open: boolean): void;
}) {
  const { tokens, strings, context } = props;
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  const open = hovered && !props.compact;
  const { onOpenChange } = props;
  useEffect(() => {
    onOpenChange(open);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
  const tone = contextRingTone(props.ratio);
  const color = tone === "danger" ? tokens.danger : tone === "warning" ? tokens.warning : tokens.foregroundMuted;
  const percent = Math.round(props.ratio * 100);
  const cost = formatSessionCost(props.cost);
  const lineHeight = Math.round(props.line * scale);
  // On web the model pill starts the row. Anchor to it so a long label
  // moves the tip left under the ring without crossing either lane edge.
  const anchorToPill = WEB && props.inPill;
  const tipWidth = 180;
  return (
    <Pressable
      accessibilityRole="image"
      accessibilityLabel={`${strings.contextWindow} ${strings.contextUsed(percent)}`}
      focusable={false}
      {...hoverProps}
      style={{ position: anchorToPill ? "static" : "relative", height: lineHeight, justifyContent: "center", marginRight: -props.nudge }}
      testID="task-card-context"
    >
      {/* In the pill it takes the pill icons' size: the card's ring outweighs the text beside it. */}
      <ContextRing ratio={props.ratio} color={color} track={withAlpha(tokens.foregroundMuted, 0.25)} variant={props.inPill ? "subtask" : "card"} />
      {open ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            ...(anchorToPill
              ? { left: `max(0px, 100% - ${tipWidth}px)`, width: tipWidth, top: "50%", marginTop: lineHeight / 2 + 6 }
              : { ...(props.inPill ? { left: -8 } : { right: -8 }), top: lineHeight + 6, minWidth: tipWidth }),
            paddingHorizontal: 8,
            paddingVertical: 8,
            gap: 4,
            ...tipChrome(props.theme),
          } as ViewStyle}
          testID="task-card-context-details"
        >
          <Text style={{ fontSize: F.sm, lineHeight: HOST_LINE.sm, fontWeight: "500", color: tokens.foreground }}>{strings.contextWindow}</Text>
          <Text style={[{ fontSize: F.base, lineHeight: HOST_LINE.base, color: tokens.foreground }, tabular]}>{strings.contextUsed(percent)}</Text>
          <Text style={[{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: tokens.foregroundMuted }, tabular]}>
            {strings.contextTokens(formatTokenCount(context.usedTokens), formatTokenCount(context.maxTokens))}
          </Text>
          {cost ? (
            <Text style={[{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: tokens.foregroundMuted }, tabular]}>{strings.sessionCost(cost)}</Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

// --- Buttons ------------------------------------------------------------------

/** A permission answer or "go answer": 28 high, radius 6; 32 and evenly split on a phone. */
export function ActionButton(props: {
  button: PermissionButton;
  tokens: TaskTokens;
  compact: boolean;
  /** Never fold to the icon (`keepsAnswerLabel`): wrap the label onto more lines instead. */
  keepLabel?: boolean;
  wrapOption?: boolean;
  disabled?: boolean;
  hint?: string;
  onPress(): void;
}) {
  const { button } = props;
  const answer = button.kind === "open" || button.kind === "question";
  const look = requestLook(button);
  // A question's option is shown as written: no Check or X reads a meaning into it.
  const option = !!button.answers;
  return (
    <CardButton
      label={answer ? button.label.replace(/\s*\u2197\s*$/, "") : button.label}
      accessibilityLabel={button.label}
      look={look}
      icon={button.kind === "question" ? "MessageCircleQuestion" : answer || option ? null : button.action.behavior === "allow" ? "Check" : "X"}
      labelOnly={option}
      wrapLabel={option ? props.wrapOption === true : props.keepLabel === true}
      tokens={props.tokens}
      compact={props.compact}
      disabled={props.disabled}
      hint={props.hint}
      onPress={props.onPress}
    />
  );
}

/**
 * Mark read: a card button's size, as Stop and "Answer" are, led by
 * Lucide's CheckCheck (a read receipt). On an unread card it wears the unread
 * dot's green as an outline: a 0.5 px border of that hue and no fill at rest,
 * the green tinted on hover, the label pulled to 4.5:1. A failed card keeps the plain
 * outline, so no green sits on its danger tint. While the request is out a
 * spinner takes the icon's place, the label stays, dimmed, and the button
 * takes no second press.
 */
function ReadControl(props: {
  tokens: TaskTokens;
  strings: ReturnType<typeof cardStrings>;
  pending: boolean;
  disabled?: boolean;
  /** An unread card's green; a failed card's button stays plain. */
  unread: boolean;
  compact: boolean;
  /** On a phone, as wide as its label: "Open tab" beside it takes the rest. */
  hug?: boolean;
  /** The line it sits on, so it centres without growing the row. */
  line: number;
  /** The parent card's hover-hint key while this action has no visible label. */
  hint?: string;
  onPress(): void;
}) {
  const { tokens, strings, pending, compact } = props;
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  const baseHeight = compact ? COMPACT_CARD_BUTTON_HEIGHT : cardButtonHeight();
  const height = taskControlHeight(baseHeight, scale);
  const label = strings.markRead;
  const iconSize = compact ? 14 : 13;
  const fit = useActionFit(label, `${scale}|${useSystemFontScale()}`, baseHeight, 2 * (compact ? 12 : 10) + iconSize + 4);
  const disabled = pending || props.disabled;
  const hover = hovered && !disabled;
  const hue = buttonHue(tokens, props.unread ? "read" : "plain");
  const color = hue.color;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={disabled ? { disabled: true, busy: pending } : undefined}
      disabled={disabled}
      onPress={props.onPress}
      {...hoverProps}
      {...hintProps(fit.iconOnly ? props.hint : undefined)}
      testID="task-card-read"
      style={({ pressed }) => ({
        ...(compact ? { flexGrow: 1, flexShrink: 0, flexBasis: "auto", minWidth: height, ...(props.hug ? { flexGrow: 0 } : null), minHeight: height, paddingVertical: 4 } : { flexShrink: 0, height }),
        marginVertical: compact ? 0 : (Math.round(props.line * scale) - height) / 2,
        paddingHorizontal: compact ? 12 : 10,
        borderRadius: compact ? 7 : 6,
        ...liftedButtonOutline(tokens, hue.border, !props.unread, surfaceLift(hover, pressed && !disabled), compact),
        backgroundColor: "transparent",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        opacity: disabled ? 0.6 : 1,
        ...webTransition,
        ...fit.style,
      })}
    >
      {pending ? (
        // The running ring without its dot, in the icon's box so the button keeps its width.
        <SpinnerRing size={iconSize} color={color} testID="task-card-read-spinner" />
      ) : (
        <Icon name="CheckCheck" size={iconSize} color={color} />
      )}
      {fit.iconOnly ? null : <Text onLayout={fit.labelLayout} numberOfLines={1} style={{ flexShrink: 0, ...fit.labelStyle, textAlign: "center", fontSize: F.sm, fontWeight: "500", color }}>
        {label}
      </Text>}
    </ActionPressable>
  );
}

interface StopControlProps {
  tokens: TaskTokens;
  strings: ReturnType<typeof cardStrings>;
  phase: StopPhase;
  /** The armed stop includes the children. */
  all: boolean;
  childrenOnly: boolean;
  parent: boolean;
  count: number;
  menuOpen: boolean;
  /** The parent card's hover-hint key while this action has no visible label. */
  hint?: string;
  compact: boolean;
  /** On a phone, as wide as its label: "Open tab" beside it takes the rest. */
  hug?: boolean;
  /** The line it sits on, so it centres without growing the row. */
  line: number;
  /** "Open tab" sits to its right with room past it: the menu opens rightwards over it, staying on the card. */
  menuLeft?: boolean;
  onPress(): void;
  onToggleMenu(): void;
  onPick(withChildren: boolean): void;
  onCloseMenu(): void;
  closeMenuLabel: string;
  theme: PluginTheme;
}

/**
 * Stop, its confirm state, and a parent's "only this / with subtasks" menu:
 * the details sidebar's stop button at a card button's size ("Answer"'s 28,
 * radius 6), a rounded rectangle led by Lucide's Power: a danger outline and
 * text with no fill. It follows the lift (`surfaceLift`): a pointer hovers and insets it, a finger shows nothing. Armed, it keeps that look, says
 * "Confirm stop" and leads with `CONFIRM_STOP_ICON`; the parent's chevron is its end. Stopping
 * it goes back to the rest look and label, dimmed, a spinner in the icon's place.
 */
function StopControl(props: StopControlProps) {
  const { tokens, strings, phase, compact } = props;
  const scale = useTasksFontScale();
  const confirming = phase === "confirming";
  const stopping = phase === "stopping";
  const stopHover = useHover();
  const chevronHover = useHover();
  const pillHovered = stopHover.hovered || chevronHover.hovered;
  // Both halves press the one pill: a pointer insets it, a finger covers it and shows nothing.
  const pulse = useLiftPress(pillHovered, "control", !stopping);
  const anchorRef = useRef<View>(null);
  const menuRef = useRef<View>(null);
  const stageRef = useRef<View>(null);
  const [menuOrigin, setMenuOrigin] = useState<{ left: number; top: number } | null>(null);
  const stopSections: MenuSection[] = [
    {
      key: "stop",
      items: [
        {
          key: "only",
          label: strings.stopOnlyThis,
          icon: "Power",
          danger: true,
          onSelect: () => props.onPick(false),
        },
        {
          key: "all",
          label: strings.stopWithChildren,
          leading: <StopTreeGlyph tokens={tokens} color={tokens.danger} />,
          danger: true,
          hint: String(props.count),
          onSelect: () => props.onPick(true),
        },
      ],
    },
  ];
  const hue = buttonHue(tokens, "danger");
  const color = hue.color;
  const stopLift = stopping ? surfaceLift(false, false) : surfaceLift(pillHovered, pulse.pressed, undefined, "control", pulse.input);
  const baseHeight = compact ? COMPACT_CARD_BUTTON_HEIGHT : cardButtonHeight();
  const height = taskControlHeight(baseHeight, scale);
  // A card button's: 7 at a phone's 32, 6 at the desktop's 28, as "Answer" is.
  const round = compact ? 7 : 6;
  const iconSize = compact ? 14 : 13;
  const label = confirming ? (props.all ? strings.confirmStopAll : strings.confirmStop) : props.childrenOnly ? strings.stopChildren : strings.stop;
  const chevronWidth = props.parent ? (compact ? 36 : 26) : 0;
  const fit = useActionFit(label, `${scale}|${useSystemFontScale()}`, baseHeight + chevronWidth, 2 * (compact ? (confirming ? 10 : 12) : 10) + iconSize + 4 + chevronWidth);
  const segment: ViewStyle = {
    ...(compact ? { minHeight: height, paddingVertical: 4 } : { height }),
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    ...webTransition,
  };
  const menuHeight = layoutMenu(stopSections, scale).height + 2 * StyleSheet.hairlineWidth;
  useLayoutEffect(() => {
    if (Platform.OS === "web" && props.menuOpen) {
      return openToolbarDetailsLayer(menuRef.current, anchorRef.current, compact ? "above" : "below");
    }
  }, [props.menuOpen, compact, props.menuLeft, menuHeight]);
  const measureMenu = () => {
    stageRef.current?.measureInWindow((sx, sy, sw, sh) => {
      anchorRef.current?.measureInWindow((x, y, width, anchorHeight) => {
        const below = y - sy + anchorHeight + 4;
        const above = y - sy - menuHeight - 6;
        const preferred = compact || below + menuHeight > sh - 8 ? above : below;
        setMenuOrigin({
          left: Math.max(8, Math.min(x - sx + (props.menuLeft ? 0 : width - STOP_MENU_WIDTH), sw - STOP_MENU_WIDTH - 8)),
          top: Math.max(8, Math.min(preferred, sh - menuHeight - 8)),
        });
      });
    });
  };
  const menu = (
    <CascadeMenu
      sections={stopSections}
      theme={props.theme}
      width={STOP_MENU_WIDTH}
      top={Platform.OS === "web" && !compact ? 4 : 0}
      align="left"
      anchorRef={anchorRef}
      onClose={props.onCloseMenu}
      testID="task-card-stop-menu"
    />
  );
  return (
    <Animated.View
      ref={anchorRef}
      collapsable={false}
      style={{
        flexDirection: "row",
        // On a phone the pill shares the action bar like the buttons, as wide
        // as its label: "Confirm stop" takes more than "Stop". Explicit grow
        // and basis, never the `flex` shorthand beside `flexShrink`. The basis
        // is 0, raised to the label's width by `fit.style`'s minWidth: native
        // Yoga (Fabric, every erratum on) sizes an "auto" basis with the inner
        // pressable grown to the whole row, so Stop beside Allow and Deny ran
        // off the card and the screen.
        ...(compact ? { flexGrow: 1, flexShrink: 0, flexBasis: 0, minWidth: height, ...(props.hug ? { flexGrow: 0 } : null) } : { flexShrink: 0, height }),
        alignSelf: "center",
        marginVertical: compact ? 0 : (Math.round(props.line * scale) - height) / 2,
        zIndex: 40,
        borderRadius: round,
        backgroundColor: "transparent",
        ...pulse.style,
        ...fit.style,
        ...(compact && props.hug && !fit.iconOnly && fit.full !== null ? { width: fit.full } : null),
      }}
      testID="task-card-stop"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={stopping ? { disabled: true, busy: true } : undefined}
        disabled={stopping}
        onPress={pulse.guard(props.onPress)}
        onPressIn={pulse.onPressIn}
        onPressOut={pulse.onPressOut}
        onTouchStart={pulse.onTouchStart}
        onTouchMove={pulse.onTouchMove}
        onTouchEnd={pulse.onTouchEnd}
        onTouchCancel={pulse.onTouchCancel}
        {...stopHover.hoverProps}
        {...hintProps(fit.iconOnly ? props.hint : undefined)}
        style={({ pressed }) => [
          segment,
          // A split pill's outline is the overlay below, but the width stays an explicit 0: when Stop
          // turns split (a running task starts subtasks), a removed borderWidth reaches Android as
          // NaN, and this `overflow: hidden` view clips to a NaN padding box, so its icon and label vanish.
          props.parent ? NO_BORDER : liftedButtonOutline(tokens, tokens.danger, false, stopLift, compact),
          {
            flexGrow: 1, flexShrink: 0, flexBasis: "auto",
            gap: 4,
            // The row drops the whole label when needed; keep the confirm icon and menu target.
            paddingHorizontal: fit.iconOnly ? 0 : compact ? (confirming ? 10 : 12) : 10,
            backgroundColor: "transparent",
            overflow: "hidden",
            borderTopLeftRadius: round,
            borderBottomLeftRadius: round,
            borderTopRightRadius: props.parent ? 0 : round,
            borderBottomRightRadius: props.parent ? 0 : round,
            opacity: stopping ? 0.6 : 1,
          },
        ]}
      >
        {stopping ? (
          // The running ring without its dot, in the icon's box so the button keeps its width.
          <SpinnerRing size={iconSize} color={color} testID="task-card-stop-spinner" />
        ) : (
          <Icon name={confirming ? CONFIRM_STOP_ICON : "Power"} size={iconSize} color={color} />
        )}
        {fit.iconOnly ? null : <Text onLayout={fit.labelLayout} numberOfLines={1} style={{ flexShrink: 0, ...fit.labelStyle, textAlign: "center", fontSize: F.sm, fontWeight: "500", color }}>
          {label}
        </Text>}
      </Pressable>
      {props.parent ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.stopOptions}
          disabled={stopping}
          onPress={pulse.guard(props.onToggleMenu)}
          onPressIn={pulse.onPressIn}
          onPressOut={pulse.onPressOut}
          onTouchStart={pulse.onTouchStart}
          onTouchMove={pulse.onTouchMove}
          onTouchEnd={pulse.onTouchEnd}
          onTouchCancel={pulse.onTouchCancel}
          {...chevronHover.hoverProps}
          {...hintProps(props.menuOpen ? undefined : "stop-options")}
          style={({ pressed }) => [
            segment,
            {
              width: compact ? 36 : 26,
              backgroundColor: props.menuOpen ? hue.hover : "transparent",
              overflow: "hidden",
              borderTopRightRadius: round,
              borderBottomRightRadius: round,
              opacity: stopping ? 0.6 : 1,
            },
          ]}
        >
          <View
            pointerEvents="none"
            testID="task-card-stop-divider"
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: BUTTON_LINE, backgroundColor: withAlpha(tokens.danger, 0.4) }}
          />
          <Icon name={compact ? "ChevronUp" : "ChevronDown"} size={compact ? 14 : 13} color={color} />
        </Pressable>
      ) : null}
      {props.parent ? (
        // One uniform outline avoids native rendering artifacts from adjoining
        // rounded borders with different side colours. Keep the menu unclipped.
        <View
          pointerEvents="none"
          testID="task-card-stop-outline"
          style={[StyleSheet.absoluteFill, liftedButtonOutline(tokens, tokens.danger, false, stopLift, compact), { borderRadius: round, opacity: stopping ? 0.6 : 1 }]}
        />
      ) : null}
      {props.parent && props.menuOpen ? Platform.OS === "web" ? (
        // The top layer preserves DOM hover and lets the trigger toggle the menu.
        <View ref={menuRef} collapsable={false} testID="task-card-stop-menu-layer"
          style={{ position: "absolute", top: compact ? -(menuHeight + 6) : height,
            ...(props.menuLeft ? { left: 0 } : { right: 0 }), width: STOP_MENU_WIDTH,
            height: menuHeight + (compact ? 6 : 4), padding: 0 }}>
          {menu}
        </View>
      ) : (
        // Escape native list cells.
        <Modal visible transparent animationType="none" statusBarTranslucent onShow={measureMenu} onRequestClose={props.onCloseMenu}>
          <View ref={stageRef} collapsable={false} testID="task-card-stop-menu-stage" onLayout={measureMenu} style={{ flex: 1 }}>
            <Pressable accessibilityLabel={props.closeMenuLabel} testID="task-card-stop-menu-backdrop" onPress={props.onCloseMenu} style={StyleSheet.absoluteFill} />
            <View accessibilityViewIsModal pointerEvents={menuOrigin ? "box-none" : "none"} testID="task-card-stop-menu-anchor"
              style={{ position: "absolute", left: menuOrigin?.left ?? 0, top: menuOrigin?.top ?? 0, width: STOP_MENU_WIDTH, opacity: menuOrigin ? 1 : 0 }}>
              {menu}
            </View>
          </View>
        </Modal>
      ) : null}
    </Animated.View>
  );
}


interface ArchiveSplitControlProps {
  tokens: TaskTokens;
  strings: ReturnType<typeof cardStrings>;
  pending: boolean;
  disabled: boolean;
  compact: boolean;
  hug?: boolean;
  line: number;
  menuOpen: boolean;
  count: number;
  theme: PluginTheme;
  onToggleMenu(): void;
  onCloseMenu(): void;
  onPick(scope: "self" | "tree"): void;
  closeMenuLabel: string;
  menuLeft?: boolean;
  hint?: string;
}

function ArchiveSplitControl(props: ArchiveSplitControlProps) {
  const { tokens, strings, compact } = props;
  const scale = useTasksFontScale();
  const stopping = props.pending || props.disabled;
  const archiveHover = useHover();
  const chevronHover = useHover();
  const pillHovered = archiveHover.hovered || chevronHover.hovered;
  const pulse = useLiftPress(pillHovered, "control", !stopping);
  const anchorRef = useRef<View>(null);
  const menuRef = useRef<View>(null);
  const stageRef = useRef<View>(null);
  const [menuOrigin, setMenuOrigin] = useState<{ left: number; top: number } | null>(null);
  const archiveSections: MenuSection[] = [
    {
      key: "archive",
      items: [
        {
          key: "only",
          label: strings.archiveOnly,
          leading: <Icon name="Archive" size={MENU.icon} color={tokens.card.archiveText} />,
          onSelect: () => props.onPick("self"),
        },
        {
          key: "all",
          label: strings.archiveWithChildren,
          leading: <StopTreeGlyph tokens={tokens} color={tokens.card.archiveText} />,
          hint: String(props.count),
          onSelect: () => props.onPick("tree"),
        },
      ],
    },
  ];
  const hue = buttonHue(tokens, "archive");
  const color = hue.color;
  const archiveLift = stopping ? surfaceLift(false, false) : surfaceLift(pillHovered, pulse.pressed, undefined, "control", pulse.input);
  const baseHeight = compact ? COMPACT_CARD_BUTTON_HEIGHT : cardButtonHeight();
  const height = taskControlHeight(baseHeight, scale);
  const round = compact ? 7 : 6;
  const iconSize = compact ? 14 : 13;
  const label = strings.details.archive;
  const chevronWidth = compact ? 36 : 26;
  const fit = useActionFit(label, `${scale}|${useSystemFontScale()}`, baseHeight + chevronWidth, 2 * (compact ? 12 : 10) + iconSize + 4 + chevronWidth);
  const segment: ViewStyle = {
    ...(compact ? { minHeight: height, paddingVertical: 4 } : { height }),
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    ...webTransition,
  };
  const menuHeight = layoutMenu(archiveSections, scale).height + 2 * StyleSheet.hairlineWidth;
  useLayoutEffect(() => {
    if (Platform.OS === "web" && props.menuOpen) {
      return openToolbarDetailsLayer(menuRef.current, anchorRef.current, compact ? "above" : "below");
    }
  }, [props.menuOpen, compact, props.menuLeft, menuHeight]);
  const measureMenu = () => {
    stageRef.current?.measureInWindow((sx, sy, sw, sh) => {
      anchorRef.current?.measureInWindow((x, y, width, anchorHeight) => {
        const below = y - sy + anchorHeight + 4;
        const above = y - sy - menuHeight - 6;
        const preferred = compact || below + menuHeight > sh - 8 ? above : below;
        setMenuOrigin({
          left: Math.max(8, Math.min(x - sx + (props.menuLeft ? 0 : width - STOP_MENU_WIDTH), sw - STOP_MENU_WIDTH - 8)),
          top: Math.max(8, Math.min(preferred, sh - menuHeight - 8)),
        });
      });
    });
  };
  const menu = (
    <CascadeMenu
      sections={archiveSections}
      theme={props.theme}
      width={STOP_MENU_WIDTH}
      top={Platform.OS === "web" && !compact ? 4 : 0}
      align="left"
      anchorRef={anchorRef}
      onClose={props.onCloseMenu}
      testID="task-card-archive-split-menu"
    />
  );
  return (
    <Animated.View
      ref={anchorRef}
      collapsable={false}
      style={{
        flexDirection: "row",
        ...(compact ? { flexGrow: 1, flexShrink: 0, flexBasis: 0, minWidth: height, ...(props.hug ? { flexGrow: 0 } : null) } : { flexShrink: 0, height }),
        alignSelf: "center",
        marginVertical: compact ? 0 : (Math.round(props.line * scale) - height) / 2,
        zIndex: 40,
        borderRadius: round,
        backgroundColor: "transparent",
        ...pulse.style,
        ...fit.style,
        ...(compact && props.hug && !fit.iconOnly && fit.full !== null ? { width: fit.full } : null),
      }}
      testID="task-card-archive-split"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={stopping ? { disabled: true, busy: props.pending } : undefined}
        disabled={stopping}
        onPress={pulse.guard(() => props.onPick("self"))}
        onPressIn={pulse.onPressIn}
        onPressOut={pulse.onPressOut}
        onTouchStart={pulse.onTouchStart}
        onTouchMove={pulse.onTouchMove}
        onTouchEnd={pulse.onTouchEnd}
        onTouchCancel={pulse.onTouchCancel}
        {...archiveHover.hoverProps}
        {...hintProps(fit.iconOnly ? props.hint : undefined)}
        style={({ pressed }) => [
          segment,
          NO_BORDER,
          {
            flexGrow: 1, flexShrink: 0, flexBasis: "auto",
            gap: 4,
            paddingHorizontal: fit.iconOnly ? 0 : compact ? 12 : 10,
            backgroundColor: "transparent",
            overflow: "hidden",
            borderTopLeftRadius: round,
            borderBottomLeftRadius: round,
            borderTopRightRadius: 0,
            borderBottomRightRadius: 0,
            opacity: stopping ? 0.6 : 1,
          },
        ]}
      >
        {props.pending ? (
          <SpinnerRing size={iconSize} color={color} testID="task-card-archive-split-spinner" />
        ) : (
          <Icon name="Archive" size={iconSize} color={color} />
        )}
        {fit.iconOnly ? null : <Text onLayout={fit.labelLayout} numberOfLines={1} style={{ flexShrink: 0, ...fit.labelStyle, textAlign: "center", fontSize: F.sm, fontWeight: "500", color }}>
          {label}
        </Text>}
      </Pressable>
      <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.archiveOptions}
          disabled={stopping}
          onPress={pulse.guard(props.onToggleMenu)}
          onPressIn={pulse.onPressIn}
          onPressOut={pulse.onPressOut}
          onTouchStart={pulse.onTouchStart}
          onTouchMove={pulse.onTouchMove}
          onTouchEnd={pulse.onTouchEnd}
          onTouchCancel={pulse.onTouchCancel}
          {...chevronHover.hoverProps}
          style={({ pressed }) => [
            segment,
            {
              width: compact ? 36 : 26,
              backgroundColor: props.menuOpen ? hue.hover : "transparent",
              overflow: "hidden",
              borderTopRightRadius: round,
              borderBottomRightRadius: round,
              opacity: stopping ? 0.6 : 1,
            },
          ]}
        >
          <View
            pointerEvents="none"
            testID="task-card-archive-split-divider"
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: BUTTON_LINE, backgroundColor: withAlpha(hue.border, 0.4) }}
          />
          <Icon name={compact ? "ChevronUp" : "ChevronDown"} size={compact ? 14 : 13} color={color} />
        </Pressable>
      <View
          pointerEvents="none"
          testID="task-card-archive-split-outline"
          style={[StyleSheet.absoluteFill, liftedButtonOutline(tokens, hue.border, false, archiveLift, compact), { borderRadius: round, opacity: stopping ? 0.6 : 1 }]}
        />
      {props.menuOpen ? Platform.OS === "web" ? (
        <View ref={menuRef} collapsable={false} testID="task-card-archive-split-menu-layer"
          style={{ position: "absolute", top: compact ? -(menuHeight + 6) : height,
            ...(props.menuLeft ? { left: 0 } : { right: 0 }), width: STOP_MENU_WIDTH,
            height: menuHeight + (compact ? 6 : 4), padding: 0 }}>
          {menu}
        </View>
      ) : (
        <Modal visible transparent animationType="none" statusBarTranslucent onShow={measureMenu} onRequestClose={props.onCloseMenu}>
          <View ref={stageRef} collapsable={false} testID="task-card-archive-split-menu-stage" onLayout={measureMenu} style={{ flex: 1 }}>
            <Pressable accessibilityLabel={props.closeMenuLabel} testID="task-card-archive-split-menu-backdrop" onPress={props.onCloseMenu} style={StyleSheet.absoluteFill} />
            <View accessibilityViewIsModal pointerEvents={menuOrigin ? "box-none" : "none"} testID="task-card-archive-split-menu-anchor"
              style={{ position: "absolute", left: menuOrigin?.left ?? 0, top: menuOrigin?.top ?? 0, width: STOP_MENU_WIDTH, opacity: menuOrigin ? 1 : 0 }}>
              {menu}
            </View>
          </View>
        </Modal>
      ) : null}
    </Animated.View>
  );
}

const STOP_MENU_WIDTH = 220;
/** A split Stop's own half: no line, but a border width set to 0 rather than removed. */
const NO_BORDER: ViewStyle = { borderWidth: 0 };

/** A drawn mark in the menu's 16 pt icon slot. */
function MenuGlyph(props: { children: ReactNode }) {
  return <View style={{ width: MENU.icon, height: MENU.icon, alignItems: "center", justifyContent: "center" }}>{props.children}</View>;
}

/** "Stop with subtasks": the parent and child tasks as one hierarchy. */
function StopTreeGlyph(props: { tokens: TaskTokens; color?: string }) {
  const muted = props.color ?? props.tokens.foregroundMuted;
  return (
    <MenuGlyph>
      <Icon name="Network" size={MENU.icon} color={muted} />
    </MenuGlyph>
  );
}

/**
 * The footer's timer text: the one part of a card that follows the clock. It
 * re-renders when its text changes (a running timer every second, "5 min
 * ago" once a minute); the card around it does not.
 */
function TimerText(props: TimeSource & { card: TaskCard; language: TasksLanguage; style: StyleProp<TextStyle> }) {
  const { card, language } = props;
  // What it still waits on leads, as the details' status line draws it ("等待 1 项完成 · 9 分钟前").
  const waiting = waitingHint(card, cardStrings(language));
  const value = useTime(props, (now) => [waiting, cardTimer(card, now, language)?.text].filter(Boolean).join(" \u00b7 "));
  return <Text style={props.style}>{value}</Text>;
}

/** A question divider's wait, its length alone ("21m"); a screen reader hears "已等待 21m". */
function WaitText(props: TimeSource & { card: TaskCard; language: TasksLanguage; style: StyleProp<TextStyle> }) {
  const { card, language } = props;
  const value = useTime(props, (now) => cardWaitLength(card, now));
  const label = useTime(props, (now) => waitedLabel(card, now, language) ?? "");
  return <Text accessibilityLabel={label || undefined} style={props.style}>{value}</Text>;
}

/** The running turn's start; it follows the clock only to add the date after midnight. */
function StartText(props: TimeSource & { card: TaskCard; style: StyleProp<TextStyle> }) {
  const { card } = props;
  const value = useTime(props, (now) => cardStart(card, now) ?? "");
  return <Text style={props.style}>{value}</Text>;
}

/**
 * With a fixed `now`, the card re-renders for a new instant only when its
 * timer text changes; with the board's `clock` a tick never reaches it (the
 * timer text reads the clock itself). Every other prop compares by identity,
 * so the board passes stable callbacks and keeps a card object until it changes.
 */
export function sameCardProps(prev: TaskCardViewProps, next: TaskCardViewProps): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof TaskCardViewProps>;
  for (const key of keys) {
    if (key === "now") continue;
    if (prev[key] !== next[key]) return false;
  }
  if (prev.now === next.now) return true;
  if (prev.now === undefined || next.now === undefined) return false;
  if (!cardLayout(next.card, next.fields, next.compact).timer) return true;
  // The en and zh texts change at the same instants.
  return cardTimer(prev.card, prev.now, "en")?.text === cardTimer(next.card, next.now, "en")?.text;
}

export const TaskCardView = memo(TaskCardViewImpl, sameCardProps);
