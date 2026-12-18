import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { MarkdownView } from "../components/markdown/markdown-view";
import { fileLocation } from "../components/markdown/render/local-path";
import { selectionColorProps } from "../components/text-selection";
import { PathContext, type PathContextValue } from "../ui/path-context";
import { folderOf, useFileLayout } from "./file-preview";
import { MARKDOWN_EXTENSIONS } from "../../shared/text-file-rpc";
import { registerDocumentPanel, type DocumentProps } from "./text-file-panel";

export function registerMarkdownFilePanel(client: unknown) {
  return registerDocumentPanel(client, {
    id: "markdown-preview",
    title: "Better Paseo Markdown",
    files: { extensions: [...MARKDOWN_EXTENSIONS] },
    maxMiB: 5,
    Content: MarkdownContent,
  });
}

function MarkdownContent({ path, workspaceId, tokens, zh, text }: DocumentProps) {
  const [source, setSource] = useState(false);
  const layout = useFileLayout(workspaceId);
  const paths = useMemo<PathContextValue>(() => ({
    cwd: folderOf(path),
    roots: [],
    mode: "relative",
    reveal: layout ? (target) => {
      const { path, lines } = fileLocation(target);
      layout.open({ panelId: "paseo/file", params: { path, ...lines } });
    } : undefined,
  }), [path, layout]);
  const { foreground, foregroundMuted, border } = tokens.hostTheme.colors;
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
        ? <Text selectable {...selectionColorProps()} style={{ color: foreground, fontFamily: "monospace" }}>{text}</Text>
        : <PathContext.Provider value={paths}>
            <MarkdownView text={text} tokens={tokens} variant="document" onRevealPath={paths.reveal} />
          </PathContext.Provider>}
    </ScrollView>
  </View>;
}
