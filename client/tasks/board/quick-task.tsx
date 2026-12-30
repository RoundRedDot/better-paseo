import React, { useLayoutEffect, useReducer, useRef, useState } from "react";
import { Platform, Pressable, View, type TextInputKeyPressEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Modal, SettingsSelect, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useHostRpc, useRpc } from "../../debug/use-rpc";
import { tasksAccessRpc } from "../../../shared/tasks-rpc";
import { pluginRoot } from "../../components/focus-ring";
import { selectionColorProps } from "../../components/text-selection";
import { SHEET_EDGE, sheetButtonStyle } from "../../ui/tokens/sheet";
import { HOST_FONT as F, TaskText as Text, useTasksFontScale } from "../typography";
import { canCarryAcrossConnections, ownsBoard } from "./access";
import { onlineConnection, useConfiguredHosts, type ConfiguredHost } from "./all-hosts";
import { quickTaskCarry } from "./carry";
import { useTasksEnabledStore } from "./enabled";
import { authorization, ownerChanged, providers, supported, transportOf, verificationFailed, workspaces, type Session } from "./quick-task-access";
import { duplicateLabels, initialForm, quickTaskForm, selection, workspaceLabels, type Target } from "./quick-task-form";
import type { BoardController } from "./use-board";

type LaunchHost = ConfiguredHost & { available: boolean; source: ConfiguredHost };

export function useQuickTaskAvailable(board: BoardController) {
  const { enabled, startupRead } = useTasksEnabledStore();
  const local = usePaseo();
  const remoteAccess = useHostRpc(tasksAccessRpc);
  const requested = board.params.hosts.length ? board.params.hosts : board.hosts.requested ?? [];
  const configured = useConfiguredHosts();
  const duplicate = duplicateLabels(configured.map((h) => h.label || h.serverId));
  const hosts: LaunchHost[] = configured
    .filter((host) => !requested.length || requested.includes(host.serverId))
    .map((host) => {
      const { serverId: id } = host;
      const available = !!id && host.status === "online" && (id === board.hostId
        ? ownsBoard() && supported(local) && !!onlineConnection(id)
        : !!remoteAccess && supported(onlineConnection(id)));
      const label = host.label || id;
      return { ...host, label: duplicate.has(label) ? `${label} · ${id}` : label, available, source: host };
    });
  return {
    hosts,
    scope: JSON.stringify([board.hostId, board.hosts.requested, hosts.map((h) => h.serverId).sort()]),
    available: enabled === true && startupRead === "done" && hosts.some((host) => host.available),
  };
}

interface Props {
  board: BoardController;
  theme: PluginTheme;
  hosts: LaunchHost[];
  close(): void;
}

export function QuickTask(props: Props) {
  const [picked, setPicked] = useState("");
  const id = props.hosts.length === 1 ? props.hosts[0]!.serverId : picked;
  return <LaunchForm key={id} {...props} host={props.hosts.find((h) => h.serverId === id)} pick={setPicked} />;
}

function LaunchForm({ board, theme, hosts, host, pick, close }: Props & { host?: LaunchHost; pick(id: string): void }) {
  const { strings, visible } = board;
  const words = strings.quick;
  const colors = theme.colors;
  const scale = useTasksFontScale();
  const toast = useToast();
  const installation = usePaseo();
  const localAccess = useRpc(tasksAccessRpc);
  const remoteAccess = useHostRpc(tasksAccessRpc);
  const { enabled, startupRead } = useTasksEnabledStore();
  const hostId = host?.serverId ?? "";
  const local = hostId === board.hostId;
  const connection = hostId ? onlineConnection(hostId) : undefined;
  const api = local ? installation : connection;
  const transport = transportOf(host);
  const localScope = local && !canCarryAcrossConnections();
  const [form, dispatch] = useReducer(quickTaskForm, initialForm);
  const { phase, targets, target, entries, prompt, choice } = form;
  const selected = selection(entries, choice);
  const busy = phase === "checking" || phase === "sent";
  const disabled = phase !== "ready" || !prompt.trim() || !target || !selected.valid;

  // Synchronous cancellation and duplicate protection also cover two presses before React commits.
  const session = useRef<Session>({ prompt: "", run: {} }).current;
  const connectionLost = !!session.unidentifiedConnection && session.unidentifiedConnection !== connection;
  const editable = !busy && !session.sent && !connectionLost
    && (session.scoped === false || !!session.account || !!session.unidentifiedConnection);
  const version = session.run;
  const active = () => !!version && version === session.run;
  function dismiss() {
    if (!session.run) return;
    session.run = undefined;
    if (session.sent) session.carry?.clear(session.sent);
    session.sent = undefined;
    close();
  }
  function invalidate(error?: unknown) {
    session.run = {};
    if (error === ownerChanged) return close();
    if (error === verificationFailed) dispatch({ type: "unverified" });
    else dispatch({ type: session.sent ? "uncertain" : "stale" });
  }
  function begin() {
    if (!visible || !host || !supported(api) || !connection || (!local && !remoteAccess)) throw session.account ? verificationFailed : new Error();
    const run = session.run = {};
    const authorize = authorization(session, run, host.source, local, api, connection, transport,
      local ? localAccess : (input) => remoteAccess!(hostId, input));
    return { run, api, connection, authorize };
  }

  async function load(workspace?: Target, opening = false, resume = false) {
    const recheck = resume || phase === "unverified";
    const recover = opening || (phase === "unverified" && !session.prompt);
    if (!host || (session.sent && !recheck)) return;
    dispatch(recheck ? { type: "suspended" } : { type: "loading", target: workspace });
    let token = session.run;
    let verified = false;
    try {
      const { run, api, connection, authorize } = begin();
      token = run;
      await authorize();
      if (session.run !== run) return;
      verified = true;
      session.carry = quickTaskCarry(hostId, !!session.scoped, { id: session.account, api, connection, transport });
      const saved = session.carry?.read();
      if (saved) {
        if (!recover && saved !== session.sent) throw new Error();
        session.sent = saved;
        session.prompt = saved.prompt;
        dispatch({ type: "recover", prompt: saved.prompt });
        return;
      }
      if (session.sent) return invalidate();
      if (recheck) dispatch({ type: "loading" });
      const choices = workspace ? undefined : await workspaces(api, authorize);
      if (session.run !== run) return;
      const remember = recover ? session.carry?.memory.choices : undefined;
      const next = workspace ?? choices?.find((w) => w.id === remember?.workspace
        && w.workspaceDirectory === remember.directory && w.projectId === remember.project);
      const models = next ? await providers(api, next, authorize) : [];
      if (session.run === run) dispatch({ type: "ready", targets: choices, target: next, entries: models, remember });
    } catch (error) {
      if (session.run !== token) return;
      invalidate(recheck && !verified && error !== ownerChanged ? verificationFailed : error);
    }
  }

  // SDK RPC wrappers and host summaries can be new objects every render. Rebind
  // only on actual connection, visibility or permission changes.
  const binding = useRef({ api, transport, connection });
  function refresh() {
    if (startupRead !== "done" || !enabled || (local && !ownsBoard())
      || (local && session.scoped !== undefined && session.scoped !== localScope)) {
      close();
      return;
    }
    if (!host) return;
    const changed = binding.current.api !== api || binding.current.transport !== transport || host.status !== "online";
    const replaced = binding.current.connection !== connection;
    binding.current = { api, transport, connection };
    const retrying = phase === "unverified" || phase === "suspended";
    if (session.scoped && ((changed && !session.account) || ((changed || replaced) && session.sent)
      || (replaced && retrying && session.unidentifiedConnection))) {
      if (session.sent) toast.show(words.uncertain);
      dismiss();
    } else if (session.scoped && session.account && (changed || replaced || phase === "suspended" || !visible)) {
      session.carry = undefined;
      if (visible && host.available) void load(undefined, false, true);
      else dispatch({ type: "suspended" });
    } else if (!replaced && !session.sent && visible && host.available) {
      void load(undefined, session.scoped === undefined);
    } else invalidate(retrying ? verificationFailed : undefined);
  }
  const latestRefresh = useRef(refresh);
  useLayoutEffect(() => { latestRefresh.current = refresh; }, [refresh]);
  useLayoutEffect(() => {
    session.run ??= {};
    latestRefresh.current();
    return () => { session.run = undefined; };
  }, [session, api, connection, transport, hostId, host?.status, host?.available, localScope, visible, enabled, startupRead]);
  useLayoutEffect(() => () => { session.sent = undefined; }, [session]);

  async function submit() {
    if (disabled || !target || !active() || session.sent || session.prompt !== prompt) return;
    let token = session.run;
    dispatch({ type: "checking" });
    try {
      const { run, api, authorize } = begin();
      token = run;
      await authorize();
      if (session.run !== run) return;
      const fresh = selection(await providers(api, target, authorize), choice);
      if (session.run !== run) return;
      if (!fresh.valid || fresh.mode?.isUnattended !== selected.mode?.isUnattended || fresh.mode?.label !== selected.mode?.label) throw new Error();
      const current = (await workspaces(api, authorize, target)).find((item) => item.id === target.id);
      if (session.run !== run) return;
      if (session.prompt !== prompt || !current || current.projectId !== target.projectId
        || current.workspaceDirectory !== target.workspaceDirectory || current.title !== target.title) throw new Error();
      const workspace = api.workspaces.ref(current);
      if (workspace.id !== target.id || ("hostId" in workspace && workspace.hostId !== hostId)
        || typeof workspace.agents?.create !== "function" || onlineConnection(hostId) !== connection) throw new Error();
      const store = session.carry;
      if (store?.read()) throw new Error();
      const attempt = store?.save(prompt) ?? { prompt };
      session.sent = attempt;
      dispatch({ type: "sent" });
      const agent = await workspace.agents.create({
        config: {
          provider: `${choice.provider}/${choice.model}`,
          ...(choice.mode ? { modeId: choice.mode } : {}),
          ...(choice.effort ? { thinkingOptionId: choice.effort } : {}),
        },
        prompt: prompt.trim(),
      });
      if (!agent?.id) throw new Error();
      // A late receipt can clear only its own attempt, never a later dialog.
      store?.clear(attempt);
      if (session.sent === attempt && (!local || (ownsBoard() && session.scoped === !canCarryAcrossConnections()))) {
        dismiss();
        toast.show(words.success, { variant: "success" });
      }
    } catch (error) {
      if (session.run !== token) return;
      invalidate(error);
    }
  }

  const disconnectedDraft = phase === "stale" && connectionLost && !!prompt;
  const message = disconnectedDraft ? words.connectionLost
    : phase === "stale" || phase === "unverified" ? words.stale : phase === "uncertain" ? words.uncertain
    : phase === "ready" && !targets.length ? words.noWorkspace
    : phase === "ready" && target && !entries.length ? words.noModels : null;
  const options = (items: { id: string; label: string }[], label = words.choose) =>
    [{ value: "", label }, ...items.map((item) => ({ value: item.id, label: item.label || item.id }))];
  const select = (name: keyof typeof choice, items: { id: string; label: string }[]) => (
    <SettingsSelect testID={`quick-task-${name}`} label={words[name]} value={choice[name]} disabled={busy}
      options={options(items, name === "effort" ? words.default : words.choose)}
      onValueChange={(value) => {
        if (busy || !active()) return;
        session.run = {};
        if (name === "model" && target && session.carry && selected.provider?.models?.some((model) => model.id === value)) {
          session.carry.memory.choices = {
            workspace: target.id, directory: target.workspaceDirectory, project: target.projectId, provider: choice.provider, model: value,
          };
        }
        dispatch({ type: "choice", name, value });
      }} />
  );
  const button = (name: string, label: string, onPress: () => void, off = false, primary = false) => (
    <Pressable testID={`quick-task-${name}`} accessibilityRole="button" accessibilityLabel={label} disabled={off} onPress={onPress}
      accessibilityState={{ disabled: off }} style={[sheetButtonStyle({ ...colors, primary }), { opacity: off ? 0.5 : 1 }]}>
      <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontSize: F.base }}>{label}</Text>
    </Pressable>
  );
  const keys = Platform.OS === "web" ? {
    // RN Web intercepts keydown and forwards the full keyboard event only via onKeyPress.
    onKeyPress(input: TextInputKeyPressEvent) {
      const event = input as TextInputKeyPressEvent & React.KeyboardEvent<HTMLElement>;
      if (event.key !== "Enter" || (!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey
        || event.defaultPrevented || event.repeat || event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      void submit();
    },
  } : {};
  return (
    <Modal title={words.title} open={visible} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <Modal.Content contentContainerStyle={{ padding: SHEET_EDGE }}>
        <View {...pluginRoot} testID="quick-task-dialog" style={{ gap: 12, minWidth: 0 }}>
          {hosts.length > 1 ? <SettingsSelect testID="quick-task-host" label={strings.host} value={hostId} disabled={busy || !!session.sent}
            options={options(hosts.filter((h) => h.available).map((h) => ({ id: h.serverId, label: h.label })))}
            onValueChange={(id) => {
              if (!active() || busy || session.sent || id === hostId || !hosts.some((h) => h.available && h.serverId === id)) return;
              session.run = undefined;
              pick(id);
            }} /> : <Text style={{ color: colors.foregroundMuted, fontSize: F.base }}>{strings.host}: {host?.label || hostId}</Text>}
          {!!targets.length && <SettingsSelect testID="quick-task-workspace" label={strings.workspace} value={target?.id ?? ""} disabled={busy}
            options={options(workspaceLabels(targets))}
            onValueChange={(id) => { if (!busy && active()) void load(targets.find((w) => w.id === id)); }} />}
          {!!entries.length && select("provider", entries.map((p) => ({ id: p.provider, label: p.label || p.provider })))}
          {selected.provider && select("model", selected.provider.models ?? [])}
          {!!selected.model?.thinkingOptions?.length && select("effort", selected.model.thinkingOptions)}
          {!!selected.modes.length && select("mode", selected.modes)}
          {host && (phase === "loading" || phase === "suspended") && <Text style={{ color: colors.foregroundMuted }}>{strings.loading}</Text>}
          {/* Android disables text selection on a non-editable TextInput. */}
          {host && phase !== "suspended" && phase !== "unverified" && (Platform.OS === "android" && disconnectedDraft
            ? <Text selectable {...selectionColorProps()} testID="quick-task-prompt-copy" accessibilityLabel={words.prompt}
                style={{ color: colors.foreground, fontSize: F.base }}>{prompt}</Text>
            : <TextInput {...keys} testID="quick-task-prompt" accessibilityLabel={words.prompt} placeholder={words.prompt} multiline
            placeholderTextColor={colors.foregroundMuted} editable={editable} value={prompt}
            onChangeText={(text) => {
              if (!editable || !active() || session.sent) return;
              // The borrowed client can change before the board receives a host update.
              if (session.unidentifiedConnection && session.unidentifiedConnection !== onlineConnection(hostId)) return invalidate();
              session.prompt = text;
              dispatch({ type: "prompt", prompt: text });
            }}
            style={{ minHeight: 100, maxHeight: 240, textAlignVertical: "top", padding: 12, borderWidth: 1, borderRadius: 8,
              borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0, fontSize: Math.round(F.base * scale) }} />)}
          {message && <Text testID="quick-task-error" accessibilityRole="alert" style={{ color: colors.statusWarning }}>{message}</Text>}
          {phase === "sent" && <Text style={{ color: colors.foregroundMuted }}>{words.sending}</Text>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            {button("cancel", session.sent ? words.close : words.cancel, dismiss)}
            {message && (!session.sent || phase === "unverified") ? button("reload", words.reload, () => { if (active()) void load(); }) :
              button("submit", busy ? words.pending : words.submit, submit, disabled, true)}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
