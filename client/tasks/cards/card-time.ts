import { formatFooterStamp, formatFullStamp } from "../../ui/time";
import type { TasksLanguage } from "../i18n";
import { settledAt, turnRunning, type TaskCard } from "../model";
import { formatApprox, formatClockTime, formatDuration, formatRelative, formatWait, formatWaitLength, formatWaited, since } from "./format";
import { cardStrings } from "./strings";

/**
 * A card's times against a clock: the footer's timer, the running turn's
 * start, how long ago something ended. Pure, so a board card, its expanded
 * subtask rows and the details' subtask rows read them the same way.
 */

export interface TimerView {
  text: string;
  /** "warning" draws the clock icon in the warning colour. */
  tone: "muted" | "warning" | "running";
}

export type Timed = Pick<TaskCard, "lane" | "timing" | "waitingOnSubtasks">;

/**
 * "12m ago" on the day of `now`, the full stamp before it; null when absent or
 * unparseable. `short` drops the seconds and this year ("10-22 16:57"), for a
 * row whose title shares the line.
 */
export function formatEnded(iso: string | null, now: number, language: TasksLanguage, short = false): string | null {
  const ago = since(iso, now);
  if (ago === null) return null;
  const at = new Date(iso!);
  const sameDay = at.toDateString() === new Date(now).toDateString();
  if (sameDay && ago < 86_400_000) return formatRelative(ago, language);
  return short ? formatFooterStamp(at, new Date(now)) : formatFullStamp(at, new Date(now));
}

/** When a card waiting for input began to wait; null for any other card or without a start. */
function waitStart(card: Timed, now: number): string | null {
  if (card.lane !== "needs_input") return null;
  const { attentionAt, turnStartedAt } = card.timing;
  return since(attentionAt, now) !== null ? attentionAt : since(turnStartedAt, now) !== null ? turnStartedAt : null;
}

/** How long a card waiting for input has waited at `now`; null for any other card or without a start. */
function waitedFor(card: Timed, now: number): number | null {
  return since(waitStart(card, now), now);
}

/** A question divider's wait, beside its clock icon: "4m"; empty when the card does not wait. */
export function cardWaitLength(card: Timed, now: number): string {
  const waited = waitedFor(card, now);
  return waited === null ? "" : formatWaitLength(waited);
}

/** How long the divider's wait has run, for a screen reader: "已等待 4m" / "Waiting for 4m"; null when the card does not wait. */
export function waitedLabel(card: Timed, now: number, language: TasksLanguage): string | null {
  const waited = waitedFor(card, now);
  return waited === null ? null : formatWaited(waited, language);
}

/**
 * The divider wait's hover hint: when the wait began, in the cards' stamp
 * (no date today, no year this year), then how long it has run:
 * "开始等待：14:15\n已等待 21m". Null when the card does not wait.
 */
export function waitedHint(card: Timed, now: number, language: TasksLanguage): string | null {
  const start = waitStart(card, now);
  const waited = since(start, now);
  if (start === null || waited === null) return null;
  const { hint } = cardStrings(language);
  return `${hint.pair(hint.waitStarted, formatFooterStamp(new Date(start), new Date(now)))}\n${formatWaited(waited, language)}`;
}

/** The footer's timer at `now`; null when there is nothing to count. `short` as `formatEnded`. */
export function cardTimer(card: Timed, now: number, language: TasksLanguage, short = false): TimerView | null {
  const timing = card.timing;
  if (card.lane === "needs_input") {
    const waited = waitedFor(card, now);
    return waited === null ? null : { text: formatWait(waited, language), tone: "warning" };
  }
  if (turnRunning(card)) {
    const ran = since(timing.turnStartedAt, now);
    return ran === null
      ? { text: cardStrings(language).starting, tone: "running" }
      : { text: formatDuration(ran), tone: "muted" };
  }
  // The host gives no start for an aggregate wait. Show the last update, not a turn clock.
  if (card.lane === "waiting") {
    const text = formatEnded(timing.updatedAt, now, language, short);
    return text ? { text, tone: "muted" } : null;
  }
  const parts: string[] = [];
  if (timing.lastTurnMs !== null) parts.push(formatApprox(timing.lastTurnMs, language));
  const ended = formatEnded(settledAt(timing), now, language, short);
  if (ended !== null) parts.push(ended);
  return parts.length ? { text: parts.join(" · "), tone: "muted" } : null;
}

/** When the running turn started, in local time; null for waits and unknown starts. */
export function cardStart(card: Timed, now: number): string | null {
  const iso = turnRunning(card) ? card.timing.turnStartedAt : null;
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : formatClockTime(at, now);
}

/**
 * The running turn's length, when input was requested, or the last update
 * with the last turn's length for settled cards.
 */
export function timerHint(card: Timed, now: number, language: TasksLanguage): string | null {
  const { hint, starting } = cardStrings(language);
  const timing = card.timing;
  const stamp = (iso: string | null) => (since(iso, now) === null ? null : formatFullStamp(new Date(iso!), new Date(now)));
  if (card.lane === "needs_input") {
    const at = stamp(timing.attentionAt) ?? stamp(timing.turnStartedAt);
    return at === null ? null : hint.pair(hint.waitingSince, at);
  }
  if (turnRunning(card)) {
    const ran = since(timing.turnStartedAt, now);
    return ran === null ? starting : hint.pair(hint.turnRunning, formatDuration(ran));
  }
  if (card.lane === "waiting") {
    const updated = stamp(timing.updatedAt);
    return updated === null ? null : hint.pair(hint.updated, updated);
  }
  const lines: string[] = [];
  if (timing.lastTurnMs !== null) lines.push(hint.pair(hint.lastTurn, formatApprox(timing.lastTurnMs, language)));
  const updated = stamp(timing.updatedAt);
  if (updated !== null) lines.push(hint.pair(hint.updated, updated));
  return lines.length ? lines.join("\n") : null;
}

/** The running turn's start as a full stamp for the footer clock's hover hint. */
export function startHint(card: Timed, language: TasksLanguage): string | null {
  const iso = turnRunning(card) ? card.timing.turnStartedAt : null;
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const { hint } = cardStrings(language);
  return hint.pair(hint.turnStarted, formatFullStamp(new Date(iso)));
}
