import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import * as pluginClient from "@getpaseo/plugin/client";
import { TEXT_PREVIEW_MIB } from "../../shared/text-file-rpc";
import { useThemeTokens, type ExtendedThemeTokens } from "../components/theme-tokens";
import { resolveLanguage } from "../i18n/settings-strings";
import { useEnhancerPreferences } from "../preferences";
import { previewKind } from "./text-formats";
import { DiagramView, JsonTree, TableView } from "./text-views";
import { SourcePreviewLines } from "../ui/preview-lines";

type FileHandle = { path: string; size: number; watch(listener: () => void): () => void };
type PanelProps = { params?: { lineStart?: number }; file: FileHandle; theme: PluginTheme; workspaceId: string };
type UseFileText = (file: FileHandle) =>
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "error"; error: Error };

export type DocumentProps = {
  lineStart?: number;
  path: string;
  workspaceId: string;
  tokens: ExtendedThemeTokens;
  zh: boolean;
  text: string;
};

export function registerDocumentPanel(client: unknown, config: {
  id: string;
  title: string;
  files: { extensions: string[] };
  maxMiB?: number;
  Content: React.ComponentType<DocumentProps>;
}) {
  if (!client || typeof client !== "object" || !("addFilePanel" in client) ||
      typeof client.addFilePanel !== "function") return;
  if (!("useFileText" in pluginClient) || typeof pluginClient.useFileText !== "function") return;
  const useFileText = pluginClient.useFileText as UseFileText;
  const { Content, maxMiB = 1, ...panel } = config;

  function Reader({ file, params, workspaceId, tokens, zh }: Omit<PanelProps, "theme"> & Pick<DocumentProps, "tokens" | "zh">) {
    const state = useFileText(file);
    if (state.status !== "ready") {
      return <Text style={{ padding: 16, color: tokens.foregroundMuted }}>
        {state.status === "error" ? state.error.message : zh ? "正在加载…" : "Loading…"}
      </Text>;
    }
    return <Content lineStart={params?.lineStart} path={file.path} workspaceId={workspaceId} tokens={tokens} zh={zh} text={state.text} />;
  }

  const unregister: () => void = client.addFilePanel({
    ...panel,
    icon: "FileText",
    Component({ file, params, theme, workspaceId }: PanelProps) {
      const preferences = useEnhancerPreferences();
      const tokens = useThemeTokens(theme, preferences);
      const zh = resolveLanguage(preferences.language) === "zh";
      const subscribe = useCallback((notify: () => void) => file.watch(notify), [file]);
      const tooLarge = useSyncExternalStore(subscribe, () => file.size > maxMiB * 1024 * 1024);
      if (tooLarge) {
        return <Text style={{ padding: 16, color: tokens.foregroundMuted }}>
          {zh ? `文件超过 ${maxMiB} MiB，请使用内置面板打开` : `File exceeds ${maxMiB} MiB. Open it in the built-in panel.`}
        </Text>;
      }
      return <Reader params={params} key={file.path} file={file} workspaceId={workspaceId} tokens={tokens} zh={zh} />;
    },
  });
  return unregister;
}

function TextContent(props: DocumentProps) {
  const { zh, tokens, path } = props;
  const [source, setSource] = useState(false);
  const kind = previewKind(path);
  if (kind === "text") return <PlainText {...props} />;
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", borderBottomWidth: 1, borderColor: tokens.hostTheme.colors.border }}>
      {(zh ? ["预览", "源代码"] : ["Preview", "Source"]).map((label, i) => {
        const selected = source === (i === 1);
        return <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected }}
          onPress={() => setSource(i === 1)} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: selected ? tokens.foreground : tokens.foregroundMuted, fontWeight: selected ? "600" : "400" }}>{label}</Text>
        </Pressable>;
      })}
    </View>
    {source ? <PlainText {...props} />
      : kind === "json" ? <JsonTree {...props} />
      : kind === "mermaid" ? <DiagramView {...props} />
      : <TableView {...props} delimiter={kind === "csv" ? "," : "\t"} />}
  </View>;
}

function PlainText({ text, tokens, path }: DocumentProps) {
  const lines = useMemo(() => text.split("\n"), [text]);
  const { size, lineHeight } = tokens.typography.mono;
  return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
    <SourcePreviewLines filename={path} text={text} lines={lines} tokens={tokens}
      style={{ color: tokens.foreground, fontFamily: tokens.fontMono, fontSize: size, lineHeight }} />
  </ScrollView>;
}

export function registerTextFilePanel(client: unknown) {
  return registerDocumentPanel(client, {
    maxMiB: TEXT_PREVIEW_MIB,
    id: "text-preview", title: "Text",
    files: { extensions: ["json", "csv", "tsv", "mermaid", "mmd"] },
    Content: TextContent,
  });
}
