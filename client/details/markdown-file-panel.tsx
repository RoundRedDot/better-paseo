import React, { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { MarkdownView } from "../components/markdown/markdown-view";
import { fileLocation } from "../components/markdown/render/local-path";
import { selectionColorProps } from "../components/text-selection";
import { PathContext, type PathContextValue } from "../ui/path-context";
import { useWorkspaceLayout, type PluginClientContext } from "@getpaseo/plugin/client";
import { folderOf } from "./file-preview";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useRpc } from "../debug/use-rpc";
import { markdownHeadingLine, missingHeading } from "./markdown-heading";
import { textFileRpc, MARKDOWN_EXTENSIONS } from "../../shared/text-file-rpc";
import { registerDocumentPanel, type DocumentProps } from "./text-file-panel";

export function registerMarkdownFilePanel(client: Pick<PluginClientContext, "addFilePanel">) {
  return registerDocumentPanel(client, {
    id: "markdown-preview",
    title: "Markdown",
    files: { extensions: [...MARKDOWN_EXTENSIONS] },
    maxMiB: 5,
    Content: MarkdownContent,
  });
}

function MarkdownContent({ lineStart, path, workspaceId, tokens, zh, text }: DocumentProps) {
  const scroll = useRef<ScrollView>(null);
  const [source, setSource] = useState(false);
  const layout = useWorkspaceLayout(workspaceId);
  const read = useRpc(textFileRpc);
  const toast = useToast();
  const paths = useMemo<PathContextValue>(() => ({
    cwd: folderOf(path),
    roots: [],
    mode: "relative",
    openSection: (target, anchor) => {
      void read({ path: target, cwd: folderOf(path) }).then((reply) => {
        if (reply.error) return toast.error(reply.error);
        const lineStart = markdownHeadingLine(reply.text ?? "", anchor);
        if (!lineStart) toast.error(missingHeading(anchor, zh));
        layout.open({ panelId: "paseo/file", params: { path: reply.path ?? target, lineStart } });
      }).catch((error: unknown) => toast.error(String(error)));
    },
    reveal: (target) => {
      const { path, lines } = fileLocation(target);
      layout.open({ panelId: "paseo/file", params: { path, ...lines } });
    },
  }), [path, layout, read, toast, zh]);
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
    <ScrollView ref={scroll} key={source ? "source" : "preview"} style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
      {source
        ? <Text selectable {...selectionColorProps()} style={{ color: foreground, fontFamily: "monospace" }}>{text}</Text>
        : <PathContext.Provider value={paths}>
            <MarkdownView lineStart={lineStart} onLocation={(y) => scroll.current?.scrollTo({ y, animated: false })} text={text} tokens={tokens} variant="document" onRevealPath={paths.reveal} />
          </PathContext.Provider>}
    </ScrollView>
  </View>;
}
