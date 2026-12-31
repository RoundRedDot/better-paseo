import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { DEFAULT_TASKS_SETTINGS, TASKS_SETTINGS, type TasksSettings } from "../../../shared/tasks-settings";
import { DEFAULT_SIDEBAR_OVERVIEW, useDeviceTasksPreferences } from "../device-preferences";
import { DEFAULT_CARD_TITLE_LINES, DEVICE_BOARD_FIELDS, deviceBoardPreferences, sharedTasksSettings, type CardTitleLineCount } from "../device-store";
import { setTasksEnabled } from "../board/enabled";
import { DEFAULT_OPEN_TASKS_SHORTCUT } from "../shortcut-model";

/**
 * The switch went on from this page and the board has not been opened since:
 * the page says where the entry appeared. Module state, so the notice
 * survives leaving and reopening the Tasks tab.
 */
let turnedOnHere = false;
const noticeListeners = new Set<() => void>();

function setTurnedOnHere(next: boolean): void {
  if (next === turnedOnHere) return;
  turnedOnHere = next;
  for (const listener of [...noticeListeners]) listener();
}

function subscribeNotice(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
}

const noticeSnapshot = () => turnedOnHere;

/** The board was opened from the notice: it has done its job. */
export function dismissEnabledNotice(): void {
  setTurnedOnHere(false);
}

/** Tests only. */
export function resetEnabledNotice(): void {
  turnedOnHere = false;
  noticeListeners.clear();
}

/**
 * The Tasks settings as the settings page edits them: the host's settings
 * record (`useSettings`, the page's one read), saves against its revision, a
 * refused save reloading the latest, and a reset that keeps the board on or
 * off. The board's store follows the record, so the sidebar entry and the
 * Command Center item come and go with the switch (`contribute.tsx`).
 */
export function useTasksForm(layout?: { compact?: boolean; platform?: string }) {
  const shared = useSettings(TASKS_SETTINGS);
  const device = useDeviceTasksPreferences(shared.status === "ready" ? shared.values : null, layout);
  const openShortcut = device.values ? device.values.openShortcut : DEFAULT_OPEN_TASKS_SHORTCUT;
  const settings = shared.status === "ready" && !device.ready && !device.error ? { ...shared, status: "loading" as const } : shared.status === "ready" && device.settings ? { ...shared, values: device.settings } : shared;
  const [localError, setLocalError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const turnedOn = useSyncExternalStore(subscribeNotice, noticeSnapshot, noticeSnapshot);

  const { save, reload, reset } = settings;
  const revision = settings.status === "ready" ? settings.revision : null;
  // A second edit while one saves would carry the same, soon stale, revision.
  const saving = settings.saving;
  const commit = useCallback(
    async (next: TasksSettings) => {
      if (shared.status !== "ready" || revision === null) return;
      setLocalError(null);
      setConflict(false);
      const current = device.settings ?? shared.values;
      const patch: Record<string, unknown> = Object.fromEntries(
        DEVICE_BOARD_FIELDS.filter((key) => next.board[key] !== current.board[key]).map((key) => [key, next.board[key]]),
      );
      if (next.sidebar.count !== current.sidebar.count) patch.sidebarCount = next.sidebar.count;
      if (Object.keys(patch).length) {
        try { await device.update(patch); }
        catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); return; }
      }
      const hostValues = sharedTasksSettings(next, shared.values);
      if (JSON.stringify(hostValues) === JSON.stringify(shared.values) || saving) return;
      if (await save(hostValues, revision)) return;
      await reload();
      setConflict(true);
    },
    [shared, device.settings, device.update, save, reload, revision, saving],
  );
  const enabled = settings.status === "ready" ? settings.values.enabled : null;
  const setEnabled = useCallback(
    (next: boolean) => {
      if (settings.status !== "ready") return;
      setTurnedOnHere(next);
      void commit({ ...settings.values, enabled: next });
    },
    [settings, commit],
  );
  // Resetting the card and board options keeps the board on or off: a reset
  // that also hid the board would read as the page breaking it. A record the
  // schema rejects has no switch to keep, so it takes the host's reset.
  const restoreDefaults = useCallback(async () => {
    setConflict(false);
    setLocalError(null);
    // The board fields, title lines and sidebar count reset; clearing sidebarCount lets
    // the device follow the layout default again (hidden on phones, shared default elsewhere).
    try { await device.restore({ ...deviceBoardPreferences(DEFAULT_TASKS_SETTINGS.board), openShortcut, sidebarCount: null, sidebarOverview: DEFAULT_SIDEBAR_OVERVIEW, askArchiveWorkspace: false }, [...DEVICE_BOARD_FIELDS, "titleLines", "sidebarCount", "sidebarOverview", "askArchiveWorkspace"]); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); return; }
    if (enabled === null) await reset();
    else if (shared.status === "ready" && revision !== null && !saving) {
      const hostValues = { ...sharedTasksSettings({ ...DEFAULT_TASKS_SETTINGS, enabled }, shared.values), sidebar: DEFAULT_TASKS_SETTINGS.sidebar };
      if (JSON.stringify(hostValues) !== JSON.stringify(shared.values)) {
        if (!(await save(hostValues, revision))) {
          await reload();
          setConflict(true);
        }
      }
    }
  }, [reset, enabled, device.restore, openShortcut, shared, revision, saving, save, reload]);
  const restoreCardDefaults = useCallback(async () => {
    if (settings.status !== "ready") return;
    setConflict(false);
    setLocalError(null);
    try { await device.update({ titleLines: DEFAULT_CARD_TITLE_LINES }); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); return; }
    await commit({ ...settings.values, density: DEFAULT_TASKS_SETTINGS.density, card: DEFAULT_TASKS_SETTINGS.card, mobile: DEFAULT_TASKS_SETTINGS.mobile });
  }, [commit, device.update, settings]);
  const restoreBoardDefaults = useCallback(async () => {
    if (settings.status !== "ready") return;
    setConflict(false);
    setLocalError(null);
    try { await device.restore({ ...deviceBoardPreferences(DEFAULT_TASKS_SETTINGS.board, device.values?.sidebarCount ?? null), titleLines: device.titleLines, openShortcut, askArchiveWorkspace: false }, [...DEVICE_BOARD_FIELDS, "askArchiveWorkspace"]); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); return; }
    await commit({ ...settings.values, board: DEFAULT_TASKS_SETTINGS.board });
  }, [commit, device.restore, device.titleLines, device.values?.sidebarCount, openShortcut, settings]);
  const setOpenShortcut = useCallback(async (openShortcut: string | null) => {
    setLocalError(null);
    try { await device.update({ openShortcut }); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); }
  }, [device.update]);
  const setSidebarOverview = useCallback(async (sidebarOverview: boolean) => {
    setLocalError(null);
    try { await device.update({ sidebarOverview }); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); }
  }, [device.update]);
  const setAskArchiveWorkspace = useCallback(async (askArchiveWorkspace: boolean) => {
    setLocalError(null);
    try { await device.update({ askArchiveWorkspace }); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); }
  }, [device.update]);
  const setTitleLines = useCallback(async (titleLines: CardTitleLineCount) => {
    setLocalError(null);
    try { await device.update({ titleLines }); }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); }
  }, [device.update]);
  useEffect(() => {
    if (enabled !== null) setTasksEnabled(enabled);
    // Turned off elsewhere: the hint about the entry no longer holds.
    if (enabled === false) setTurnedOnHere(false);
  }, [enabled]);

  return { settings, askArchiveWorkspace: device.values?.askArchiveWorkspace === true, setAskArchiveWorkspace, sidebarOverview: device.sidebarOverview, setSidebarOverview, openShortcut, shortcutReady: device.ready, setOpenShortcut, titleLines: device.titleLines, setTitleLines, localError: localError ?? device.error, conflict, commit, setEnabled, restoreDefaults, restoreCardDefaults, restoreBoardDefaults, turnedOn: turnedOn && enabled === true };
}

export type TasksForm = ReturnType<typeof useTasksForm>;
