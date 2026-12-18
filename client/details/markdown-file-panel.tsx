import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import * as pluginClient from "@getpaseo/plugin/client";
import { MarkdownView } from "../components/markdown/markdown-view";
import { fileLocation } from "../components/markdown/render/local-path";
import { selectionColorProps } from "../components/text-selection";
import { useThemeTokens } from "../components/theme-tokens";
import { resolveLanguage } from "../i18n/settings-strings";
import { useEnhancerPreferences } from "../preferences";
import { PathContext, type PathContextValue } from "../ui/path-context";
import { folderOf, useFileLayout } from "./file-preview";

const MAX_MARKDOWN_BYTES = 1024 * 1024;

type FileHandle = { path: string; size: number; watch(listener: () => void): () => void };
type PanelProps = { file: FileHandle; theme: PluginTheme; workspaceId: string };
type UseFileText = (file: FileHandle) =>
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "error"; error: Error };

export function registerMarkdownFilePanel(client: unknown) {
  if (!client || typeof client !== "object" || !("addFilePanel" in client) ||
      typeof client.addFilePanel !== "function") return;
  if (!("useFileText" in pluginClient) || typeof pluginClient.useFileText !== "function") return;
  const useFileText = pluginClient.useFileText as UseFileText;
  const unregister: () => void = client.addFilePanel({
    id: "markdown-preview",
    title: "Better Paseo Markdown",
    icon: "FileText",
    files: { extensions: ["md"] },
    Component({ file, theme, workspaceId }: PanelProps) {
      const preferences = useEnhancerPreferences();
      const tokens = useThemeTokens(theme, preferences);
      const zh = resolveLanguage(preferences.language) === "zh";
      const subscribe = useCallback((notify: () => void) => file.watch(notify), [file]);
      const tooLarge = useSyncExternalStore(subscribe, () => file.size > MAX_MARKDOWN_BYTES);
      if (tooLarge) {
        return <Text style={{ padding: 16, color: theme.colors.foregroundMuted }}>
          {zh ? "Markdown 文件超过 1 MiB，请使用内置面板打开" : "Markdown file exceeds 1 MiB. Open it in the built-in panel."}
        </Text>;
      }
      return <MarkdownContent key={file.path} file={file} workspaceId={workspaceId}
        useFileText={useFileText} tokens={tokens} zh={zh} />;
    },
  });
  return unregister;
}

function MarkdownContent({ file, workspaceId, useFileText, tokens, zh }: {
  file: FileHandle;
  workspaceId: string;
  useFileText: UseFileText;
  tokens: ReturnType<typeof useThemeTokens>;
  zh: boolean;
}) {
  const state = useFileText(file);
  const [source, setSource] = useState(false);
  const layout = useFileLayout(workspaceId);
  const paths = useMemo<PathContextValue>(() => ({
    cwd: folderOf(file.path),
    roots: [],
    mode: "relative",
    reveal: layout ? (target) => {
      const { path, lines } = fileLocation(target);
      layout.open({ panelId: "paseo/file", params: { path, ...lines } });
    } : undefined,
  }), [file.path, layout]);
  const { foreground, foregroundMuted, border } = tokens.hostTheme.colors;
  if (state.status !== "ready") {
    return <Text style={{ padding: 16, color: foregroundMuted }}>
      {state.status === "error" ? state.error.message : zh ? "正在加载…" : "Loading…"}
    </Text>;
  }
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", borderBottomWidth: 1, borderColor: border }}>
      {(zh ? ["预览", "源代码"] : ["Preview", "Source"]).map((label, index) => {
        const selected = source === (index === 1);
        return <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected }}
          onPress={() => setSource(index === 1)} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: selected ? foreground : foregroundMuted, fontWeight: selected ? "600" : "400" }}>{label}</Text>
        </Pressable>;
      })}
    </View>
    <ScrollView key={source ? "source" : "preview"} style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
      {source
        ? <Text selectable {...selectionColorProps()} style={{ color: foreground, fontFamily: "monospace" }}>{state.text}</Text>
        : <PathContext.Provider value={paths}>
            <MarkdownView text={state.text} tokens={tokens} variant="document" onRevealPath={paths.reveal} />
          </PathContext.Provider>}
    </ScrollView>
  </View>;
}
