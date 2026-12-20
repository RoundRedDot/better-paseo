import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import React from "react";
import { Platform, View, Text, StyleSheet } from "react-native";
import { DetailsShellContext } from "../details/contracts";
import { ProseRedrawContext } from "../ui/prose-text";
import { Glyph } from "./glyph";
import { usePaseo } from "@getpaseo/plugin/client";
import { useCodexProvider } from "../state/provider-family";
import { surfaceProps } from "./view-props";
import { radiusV2, space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { ToolbarItem } from "../ui/toolbar-button";
import { FooterDetails, useFooterDetailsWidth } from "./footer-details";
import { useCopy } from "../ui/use-copy";
import {
  AgentDivider, AgentErrorLine, AgentIdentityStrip, AgentMarkdown, AgentSection, modeColor, useCardMobile, useLiveAgent, type AgentField,
} from "./agent-card-content";
import { CatalogView } from "./paseo-catalog-views";
import { SendAgentPromptView, AgentOperationView, PermissionAnswerNote, PermissionQuestions, PermissionRequest, PermissionRequestId } from "./agent-operation-views";
import { readPermissionRequest, type AgentStatusData } from "../tools/agent-status";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { ProviderLogo } from "./provider-logo";
import { useFooterModel, useProviderMode } from "../state/footer-model";
import { selectableSurface } from "./selection";
import { selectionSurface } from "./selection-actions";
import type {
  PaseoCreateAgentData,
  PaseoToolData,
} from "../../shared/contracts";

interface PaseoToolCalloutProps {
  data: PaseoToolData;
  tokens: ExtendedThemeTokens;
  raw?: boolean;
  compact?: boolean;
  /** The host's error for a failed call, drawn as the card's first line. */
  error?: string;
  translationAgentId?: string;
}

/**
 * The body of a Paseo agent tool call. It draws no frame, header or
 * disclosure of its own (plan §3.3 item 5): it sits inside the tool card,
 * whose header already names the call and whose open state decides whether
 * this is mounted at all.
 */
export function PaseoToolCallout({ data, tokens, raw = false, compact = false, error, translationAgentId }: PaseoToolCalloutProps) {
  return (
    <View {...surfaceProps(selectionSurface)} style={styles.body}>
      {data.tool === "create_agent" && data.createAgent && (
        <CreateAgentView data={data.createAgent} tokens={tokens} raw={raw} compact={compact} error={error} />
      )}
      {data.sendAgentPrompt ? <SendAgentPromptView data={data.sendAgentPrompt} tokens={tokens} raw={raw} compact={compact} error={error} /> : null}
      {data.agentOperation ? <AgentOperationView data={data.agentOperation} tokens={tokens} raw={raw} compact={compact} error={error} translationAgentId={translationAgentId} /> : null}
      {data.catalog ? <CatalogView data={data.catalog} tokens={tokens} raw={raw} compact={compact} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 10, ...selectableSurface },
});

function CreateAgentView({ data, tokens, raw, compact, error }: {
  data: PaseoCreateAgentData;
  tokens: ExtendedThemeTokens;
  raw: boolean;
  compact: boolean;
  error?: string;
}) {
  const mobile = useCardMobile(compact);
  const form = React.useContext(DetailsShellContext)?.form;
  const redraw = React.useContext(ProseRedrawContext);
  const [settled, setSettled] = React.useState(false);
  // EnrichedMarkdown can finish drawing offscreen even when React mounted
  // before the slide. Remount only the prompt once the drawer is in place.
  React.useLayoutEffect(() => {
    if (Platform.OS !== "ios" || form !== "drawer" || data.status !== "created" || raw || settled) return;
    return redraw?.onRedraw(() => setSettled(true));
  }, [form, data.status, raw, settled, redraw]);
  const paseo = usePaseo();
  const live = useLiveAgent(data.agentId);
  const cwd = live.cwd ?? null;
  const { modelName, thinkingLabel } = useFooterModel(paseo, data.provider, data.model ?? null,
    data.thinkingOptionId ?? null, cwd, { requireCwd: false });
  const mode = useProviderMode(paseo, data.provider, data.modeId ?? null, cwd);
  const thinking = thinkingLabel ?? data.thinkingOptionId;
  const fields: AgentField[] = [];
  if (data.model) fields.push({ key: "model", icon: "Cpu", label: modelName ?? data.model });
  if (thinking) fields.push({ key: "thinking", icon: "Brain", label: thinking, iconColor: tokens.accent,
    accessibilityLabel: `Thinking: ${thinking}` });
  const modeLabel = mode?.label ?? data.modeId ?? "未指定";
  fields.push({ key: "permissions", icon: mode?.icon ?? "Shield", label: modeLabel,
    iconColor: modeColor(mode?.colorTier, tokens), accessibilityLabel: `Permissions: ${modeLabel}` });
  const { language } = useEnhancerPreferences();
  if (data.subscribed !== undefined) fields.push({ key: "subscription", icon: data.subscribed ? "Bell" : "BellOff",
    label: toolbarLabel(data.subscribed ? "Subscribed" : "Not subscribed", language) });
  if (data.detached !== undefined) fields.push({ key: "relationship", icon: "GitBranch",
    label: toolbarLabel(data.detached ? "Detached" : "Attached", language) });
  if (data.status === "created" && !data.agentId) fields.push({ key: "missing-id", icon: "CircleHelp", label: "ID unavailable" });
  const state = data.status === "failed" || data.status === "canceled" ? undefined :
    live.status ?? (data.status === "running" ? "running" : undefined);
  return (
    <View testID="create-agent" style={{ gap: space.sm, minWidth: 0 }}>
      <AgentIdentityStrip testID="create-agent" tokens={tokens} mobile={mobile} fields={fields.slice(data.model ? 1 : 0)}
        state={state} agentId={data.agentId}
        leading={data.model ? <ModelName provider={data.provider} model={data.model} modelName={modelName}
          thinkingLabel={thinking} tokens={tokens} mobile={mobile} /> : undefined}
        provider={data.model ? undefined : data.provider} />
      <AgentDivider tokens={tokens} />
      {data.status === "failed" && error ? <AgentErrorLine text={error.split("\n")[0]!} tokens={tokens} /> : null}
      <AgentSection label={raw ? undefined : "Prompt"} tokens={tokens}>
        <AgentMarkdown key={settled ? "settled" : "initial"} text={data.initialPrompt} tokens={tokens} raw={raw} mobile={mobile} /></AgentSection>
    </View>
  );
}

/** The sender and event come from host provenance; the response never decides status. */
export function agentStatusColor(data: AgentStatusData, tokens: ExtendedThemeTokens): string {
  return data.status === "errored" ? tokens.danger : data.status === "needs permission" ? tokens.warning :
    data.status === "finished" ? tokens.success : tokens.foregroundMuted;
}

/** A child agent's notification: who sent it, then its reply, error or permission request. */
export function AgentStatusView({ data, tokens, raw = false, compact = false, translationAgentId }: {
  data: AgentStatusData; tokens: ExtendedThemeTokens; raw?: boolean; compact?: boolean; translationAgentId?: string;
}) {
  const mobile = useCardMobile(compact);
  const live = useLiveAgent(data.agentId);
  const codex = useCodexProvider(data.status === "finished" ? live.provider : undefined);
  const permission = !raw && data.status === "needs permission" ? readPermissionRequest(data.body) : undefined;
  const reply = permission ? permission.rest : data.body;
  const fields: AgentField[] = live.model ? [{ key: "model", icon: "Cpu", label: live.model }] : [];
  const state = data.status === "needs permission" ? "waiting" : data.status === "errored" ? "error" : live.status;
  const hasIdentity = Boolean(live.provider || fields.length || state || data.agentId);
  const errorLine = !raw && data.status === "errored" ? reply.split("\n").map((line) => line.trim()).find(Boolean) : undefined;
  const rest = errorLine ? reply.slice(reply.indexOf(errorLine) + errorLine.length).trim() : reply;
  return <View testID="agent-status" style={{ gap: space.sm, minWidth: 0 }}>
    {hasIdentity ? <AgentIdentityStrip testID="agent-status" provider={live.provider} fields={fields} state={state}
      agentId={data.agentId} tokens={tokens} mobile={mobile} /> : null}
    {hasIdentity && (errorLine || rest || permission) ? <AgentDivider tokens={tokens} /> : null}
    {errorLine ? <AgentErrorLine text={errorLine} tokens={tokens} /> : null}
    {permission?.questions ? <PermissionQuestions questions={permission.questions} tokens={tokens} mobile={mobile} translationAgentId={translationAgentId} /> : null}
    {permission && !permission.questions ? <PermissionRequest testID="agent-status-permission" title={permission.title}
      description={permission.description} command={permission.command} plan={permission.plan} tokens={tokens} mobile={mobile} translationAgentId={translationAgentId} /> : null}
    {permission ? <PermissionAnswerNote tokens={tokens} /> : null}
    {permission?.requestId ? <PermissionRequestId requestId={permission.requestId} tokens={tokens} /> : null}
    {rest ? <AgentSection label={data.status === "finished" && !raw ? "Reply" : undefined} tokens={tokens}>
      <AgentMarkdown testID="agent-status-body" text={rest} tokens={tokens} raw={raw} mobile={mobile} codexDirectives={codex} assistantReply={data.status === "finished" && !raw} /></AgentSection> : null}
  </View>;
}

/** Copies the model ID exactly as requested, without provider or metadata. */
function ModelName({ provider, model, modelName, thinkingLabel, tokens, mobile }: {
  provider: string;
  model: string;
  modelName: string | null;
  thinkingLabel?: string;
  tokens: ExtendedThemeTokens;
  mobile: boolean;
}) {
  const { copied, copy } = useCopy();
  const capabilities = useInputCapabilities();
  const detailsWidth = useFooterDetailsWidth();
  return (
    <View testID="create-agent-model" style={{ minWidth: 0, maxWidth: "100%", flexShrink: 1 }}>
      <ToolbarItem label={copied ? "Copied" : "Copy model name"} accessibilityLabel="Copy model name"
        tokens={tokens} align="start" onPress={() => { void copy(model, { label: "Copy model name" }); }}
        details={<FooterDetails modelId={model} modelName={modelName ?? model} thinkingLabel={thinkingLabel ?? "未指定"} tokens={tokens} />}
        detailsWidth={detailsWidth} hitSlop={mobile ? 10 : 4}
        buttonStyle={{ width: "auto", height: "auto", minHeight: mobile ? 20 : capabilities.touch ? 44 : 20,
          flexDirection: "row", gap: 5, minWidth: 0, maxWidth: "100%" }}>
        <ProviderLogo provider={provider} size={12} neutralColor={tokens.foregroundMuted} />
        <Text testID="create-agent-model-label" style={{ fontSize: 12, lineHeight: 20, fontFamily: tokens.fontUi,
          fontWeight: "500", color: tokens.foreground, flexShrink: 1, minWidth: 0 }}>{modelName ?? model}</Text>
      </ToolbarItem>
    </View>
  );
}
