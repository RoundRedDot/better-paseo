import React, { useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";
import type { PaseoApi, PaseoProviderSnapshotResult, PaseoWorkspace } from "@getpaseo/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Modal, SettingsSelect, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { tasksAccessRpc } from "../../../shared/tasks-rpc";
import { pluginRoot } from "../../components/focus-ring";
import { useRpc } from "../../debug/use-rpc";
import { SHEET_EDGE, sheetButtonStyle } from "../../ui/tokens/sheet";
import { HOST_FONT as F, TaskText as Text, useTasksFontScale } from "../typography";
import { canCarryAcrossConnections, ownsBoard } from "./access";
import { onlineConnection, useConfiguredHosts } from "./all-hosts";
import { quickTaskCarry } from "./carry";
import { tasksEnabled, tasksStartupRead } from "./enabled";
import type { BoardController } from "./use-board";

type Provider = PaseoProviderSnapshotResult["entries"][number];
type Target = PaseoWorkspace & { workspaceDirectory: string };
const emptyChoice = { provider: "", model: "", effort: "", mode: "" };

function supported(api: PaseoApi) {
  return ownsBoard() && tasksStartupRead() === "done" && tasksEnabled() === true
    && typeof api.workspaces?.list === "function" && typeof api.workspaces.ref === "function"
    && typeof api.providers?.waitForReady === "function";
}

export function useQuickTaskAvailable(id: string) {
  const api = usePaseo();
  const hosts = useConfiguredHosts();
  return !!id && supported(api) && hosts.some((host) => host.serverId === id && host.status === "online");
}

function ready(item: PaseoWorkspace): item is Target {
  // Plugin workspace refs with a hostId route through another host instead of the local SDK.
  return !("hostId" in item) && !!item.id.trim() && !!item.workspaceDirectory?.trim() && !item.internal && !item.background
    && item.archivingAt == null && (item.setupStatus == null || item.setupStatus === "completed");
}

async function workspaces(api: PaseoApi, authorize: () => Promise<void>, target?: Target) {
  const result = new Map<string, Target>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    await authorize();
    const { entries, pageInfo } = await api.workspaces.list({
      ...(target ? { filter: { idPrefix: target.id } } : {}), page: { limit: 200, cursor },
    });
    for (const entry of entries) if (ready(entry)) result.set(entry.id, entry);
    if (!pageInfo.hasMore) return [...result.values()];
    if (!pageInfo.nextCursor || seen.has(pageInfo.nextCursor)) throw new Error();
    cursor = pageInfo.nextCursor;
    seen.add(cursor);
  }
}

async function providers(api: PaseoApi, target: Target, authorize: () => Promise<void>) {
  await authorize();
  const { entries, cwd } = await api.providers.waitForReady({ cwd: target.workspaceDirectory });
  if (cwd !== undefined && cwd !== target.workspaceDirectory) throw new Error();
  return entries.filter((p) => p.enabled && p.status === "ready" && p.provider.trim() && !p.provider.includes("/"))
    .map((p) => ({ ...p, models: p.models?.filter((m) => m.provider === p.provider && m.isSelectable !== false && m.id.trim()) }))
    .filter((p) => p.models?.length);
}

function selection(entries: Provider[], choice: typeof emptyChoice) {
  const provider = entries.find((p) => p.provider === choice.provider);
  const model = provider?.models?.find((m) => m.id === choice.model);
  const modes = provider?.modes ?? [];
  const mode = modes.find((m) => m.id === choice.mode && m.id.trim());
  const effort = model?.thinkingOptions?.find((e) => e.id === choice.effort);
  // An advertised mode can grant permissions. Never infer one from list order or a default.
  const valid = !!model && (modes.length ? !!mode : !choice.mode) && (!choice.effort || !!effort);
  return { provider, model, modes, mode, effort, valid };
}

export function QuickTask({ board, theme, host, close }: {
  board: BoardController; theme: PluginTheme; host: string; close(): void;
}) {
  const { strings, hostId, visible } = board;
  const words = strings.quick;
  const colors = theme.colors;
  const scale = useTasksFontScale();
  const toast = useToast();
  const api = usePaseo(); // The installation, never the merged board proxy.
  const access = useRpc(tasksAccessRpc);
  const own = useConfiguredHosts().find((item) => item.serverId === hostId);
  const [targets, setTargets] = useState<Target[]>([]);
  const [target, setTarget] = useState<Target>();
  const [entries, setEntries] = useState<Provider[]>([]);
  const [choice, setChoice] = useState(emptyChoice);
  const [prompt, setPrompt] = useState("");
  const latestPrompt = useRef("");
  const [phase, setPhase] = useState<"loading" | "ready" | "checking" | "sent" | "uncertain" | "stale">("loading");
  // Invalidate old handlers synchronously, including two presses before React renders.
  const generation = useRef(0);
  const connection = useRef<PaseoApi | undefined>(undefined);
  const sent = useRef<{ prompt: string } | null>(null);
  const carry = useRef<ReturnType<typeof quickTaskCarry>>(undefined);
  const account = useRef<string | null>(null);
  const scoped = !canCarryAcrossConnections();
  const transport = JSON.stringify([own?.activeConnection?.type, own?.activeConnection?.address]);
  const initial = useRef({ api, transport, scoped });
  const [suspended, setSuspended] = useState(false);
  const selected = selection(entries, choice);
  const busy = phase === "checking" || phase === "sent";
  const disabled = phase !== "ready" || !target || !selected.valid || !prompt.trim();

  function invalidate() {
    generation.current++;
    setTargets([]);
    setTarget(undefined);
    setEntries([]);
    setChoice(emptyChoice);
    setPhase(sent.current ? "uncertain" : "stale");
  }

  function authorization(run: number) {
    function check() {
      if (run !== generation.current || !visible || !supported(api) || !hostId || own?.serverId !== hostId || own.status !== "online"
        || !connection.current || onlineConnection(hostId) !== connection.current
        || (Platform.OS === "web" ? typeof document !== "undefined" && document.visibilityState === "hidden"
          : AppState.currentState && AppState.currentState !== "active")) throw new Error();
    }
    return async () => {
      check();
      const result = await access({});
      check();
      // The local RPC covers account permissions and pre-account owners. No fallback on RPC failure.
      if (result.status !== "ready" || result.access !== "owner" || result.values.enabled !== true
        || result.scoped !== scoped || scoped !== !canCarryAcrossConnections()) throw new Error();
      if (scoped) {
        // The RPC decides ownership. An optional account identity binds recovery more narrowly.
        const client = api as PaseoApi & { access?: { status(): Promise<{ currentAccount: { id: string } }> } };
        if (!client.access) {
          if (account.current) throw new Error();
          return;
        }
        const { currentAccount } = await client.access.status();
        check();
        if (!currentAccount.id || (account.current && account.current !== currentAccount.id)) throw new Error();
        account.current = currentAccount.id;
      }
    };
  }

  async function load(next?: Target, recover = false, resume = false) {
    if (sent.current) return;
    const run = ++generation.current;
    const authorize = authorization(run);
    setPhase("loading");
    setChoice(emptyChoice);
    setEntries([]);
    setTarget(next);
    try {
      if (next) {
        const available = await providers(api, next, authorize);
        await authorize();
        if (generation.current === run) setEntries(available);
      } else {
        setTargets([]);
        connection.current = onlineConnection(hostId);
        await authorize();
        if (generation.current !== run || !connection.current) return;
        if (resume) {
          initial.current = { api, transport, scoped };
          setSuspended(false);
          resume = false; // A later list failure can now safely offer Reload with the draft.
        }
        const owner = account.current ? { id: account.current, api, connection: connection.current, transport } : undefined;
        carry.current = quickTaskCarry(hostId, owner);
        const pending = carry.current?.read();
        if (pending) {
          if (!recover) throw new Error();
          sent.current = pending;
          setPrompt(pending.prompt);
          setPhase("uncertain");
          return;
        }
        const available = await workspaces(api, authorize);
        await authorize();
        if (generation.current === run) setTargets(available);
      }
      if (generation.current === run) setPhase("ready");
    } catch {
      if (generation.current === run) {
        if (resume) close();
        else invalidate();
      }
    }
  }

  useLayoutEffect(() => () => { sent.current = null; }, []);

  useLayoutEffect(() => {
    const changed = initial.current.api !== api || initial.current.transport !== transport;
    if (initial.current.scoped !== scoped) dismiss();
    else if (scoped && (changed || suspended || own?.status !== "online")) {
      if (sent.current || !account.current) disconnect();
      else {
        // Keep the draft only in this mounted screen. Do not reveal it until
        // the host confirms both ownership and the same account again.
        invalidate();
        setSuspended(true);
        if (visible && own?.status === "online") void load(undefined, false, true);
      }
    } else if (!sent.current && visible && supported(api) && own?.status === "online") void load(undefined, generation.current === 0);
    else invalidate();
    return () => { generation.current++; };
  }, [api, hostId, visible, own?.status, transport, scoped]);

  // Some clients replace the borrowed handle without changing the host summary.
  // Never rely on this signal for permission: it can also survive reconnects.
  useLayoutEffect(() => {
    if (tasksStartupRead() !== "done" || !ownsBoard()) {
      // Hide until explicitly reopened with a fresh grant. This is not a user discard.
      close();
    } else if (sent.current && onlineConnection(hostId) !== connection.current) {
      if (scoped) disconnect();
      else if (phase === "sent") invalidate();
    }
  });

  function disconnect() {
    if (sent.current) toast.show(words.uncertain);
    dismiss();
  }

  function dismiss() {
    generation.current++;
    if (sent.current) carry.current?.clear(sent.current);
    sent.current = null;
    close();
  }

  const version = generation.current;
  async function submit() {
    if (disabled || !target || version !== generation.current || sent.current || latestPrompt.current !== prompt) return;
    const run = ++generation.current;
    const authorize = authorization(run);
    setPhase("checking");
    try {
      const fresh = selection(await providers(api, target, authorize), choice);
      if (!fresh.valid || fresh.mode?.isUnattended !== selected.mode?.isUnattended || fresh.mode?.label !== selected.mode?.label) throw new Error();
      const current = (await workspaces(api, authorize, target)).find((item) => item.id === target.id);
      if (!current || current.projectId !== target.projectId || current.workspaceDirectory !== target.workspaceDirectory
        || current.name !== target.name || current.title !== target.title || current.gitRuntime?.currentBranch !== target.gitRuntime?.currentBranch) throw new Error();
      await authorize();
      if (generation.current !== run) return;
      if (latestPrompt.current !== prompt) throw new Error();
      const workspace = api.workspaces.ref(current);
      if (workspace.id !== target.id || typeof workspace.agents?.create !== "function") throw new Error();
      // Even a rejection can mean that the host started the agent but lost the reply.
      const store = carry.current;
      if (store?.read()) throw new Error();
      const attempt = store?.save(prompt) ?? { prompt };
      sent.current = attempt;
      setPhase("sent");
      const agent = await workspace.agents.create({
        config: {
          provider: `${choice.provider}/${choice.model}`,
          ...(choice.mode ? { modeId: choice.mode } : {}),
          ...(choice.effort ? { thinkingOptionId: choice.effort } : {}),
        },
        prompt: prompt.trim(),
      });
      if (!agent?.id) throw new Error();
      // Validation can expire while the SDK is sending. A later receipt still
      // confirms this attempt, but cannot dismiss another dialog or a new draft.
      store?.clear(attempt);
      if (sent.current === attempt && ownsBoard() && scoped === !canCarryAcrossConnections()) {
        dismiss();
        toast.show(words.success, { variant: "success" });
      }
    } catch {
      if (generation.current === run) invalidate();
    }
  }

  const message = phase === "stale" ? words.stale : phase === "uncertain" ? words.uncertain
    : phase === "ready" && !targets.length ? words.noWorkspace
    : phase === "ready" && target && !entries.length ? words.noModels : null;
  const options = (items: { id: string; label: string }[], label = words.choose) =>
    [{ value: "", label }, ...items.map((item) => ({ value: item.id, label: item.label || item.id }))];
  const select = (name: keyof typeof choice, items: { id: string; label: string }[]) => (
    <SettingsSelect testID={`quick-task-${name}`} label={words[name]} value={choice[name]} disabled={busy}
      options={options(items, name === "effort" ? words.default : words.choose)}
      onValueChange={(value) => {
        if (busy || version !== generation.current) return;
        generation.current++;
        if (name === "provider") setChoice({ ...emptyChoice, provider: value });
        else if (name === "model") setChoice({ ...choice, model: value, effort: "" });
        else setChoice({ ...choice, [name]: value });
      }} />
  );
  const button = (name: string, label: string, onPress: () => void, off = false, primary = false) => (
    <Pressable testID={`quick-task-${name}`} accessibilityRole="button" accessibilityLabel={label} disabled={off} onPress={onPress}
      accessibilityState={{ disabled: off }} style={[sheetButtonStyle({ ...colors, primary }), { opacity: off ? 0.5 : 1 }]}>
      <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontSize: F.base }}>{label}</Text>
    </Pressable>
  );
  if (suspended) return (
    <Modal title={words.title} open={visible} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <Modal.Content contentContainerStyle={{ padding: SHEET_EDGE }}>
        <Text style={{ color: colors.foregroundMuted }}>{strings.loading}</Text>
        {button("cancel", words.cancel, dismiss)}
      </Modal.Content>
    </Modal>
  );
  return (
    <Modal title={words.title} open={visible} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <Modal.Content contentContainerStyle={{ padding: SHEET_EDGE }}>
        <View {...pluginRoot} testID="quick-task-dialog" style={{ gap: 12, minWidth: 0 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: F.base }}>{strings.host}: {host || hostId}</Text>
          {!!targets.length && <SettingsSelect testID="quick-task-workspace" label={strings.workspace} value={target?.id ?? ""} disabled={busy}
            options={options(targets.map((w) => ({ id: w.id, label: `${w.projectCustomName || w.projectDisplayName} / ${w.title || w.name} · ${w.workspaceDirectory}` })))}
            onValueChange={(id) => { if (!busy && version === generation.current) void load(targets.find((w) => w.id === id)); }} />}
          {!!entries.length && select("provider", entries.map((p) => ({ id: p.provider, label: p.label || p.provider })))}
          {selected.provider && select("model", selected.provider.models ?? [])}
          {!!selected.model?.thinkingOptions?.length && select("effort", selected.model.thinkingOptions)}
          {!!selected.modes.length && select("mode", selected.modes)}
          {phase === "loading" && <Text style={{ color: colors.foregroundMuted }}>{strings.loading}</Text>}
          <TextInput testID="quick-task-prompt" accessibilityLabel={words.prompt} placeholder={words.prompt} multiline
            placeholderTextColor={colors.foregroundMuted} editable={!busy && !sent.current} value={prompt}
            onChangeText={(text) => { latestPrompt.current = text; setPrompt(text); }}
            style={{ minHeight: 100, maxHeight: 240, textAlignVertical: "top", padding: 12, borderWidth: 1, borderRadius: 8,
              borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0, fontSize: Math.round(F.base * scale) }} />
          {message && <Text testID="quick-task-error" accessibilityRole="alert" style={{ color: colors.statusWarning }}>{message}</Text>}
          {phase === "sent" && <Text style={{ color: colors.foregroundMuted }}>{words.sending}</Text>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            {button("cancel", sent.current ? words.close : words.cancel, dismiss)}
            {message && !sent.current ? button("reload", words.reload, () => void load()) :
              button("submit", busy ? words.pending : words.submit, submit, disabled, true)}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
