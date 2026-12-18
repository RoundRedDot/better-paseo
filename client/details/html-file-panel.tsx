import React, { useCallback, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { selectionColorProps } from "../components/text-selection";
import * as pluginClient from "@getpaseo/plugin/client";
import { hostLanguage, useHostLanguageVersion } from "../i18n/host-language";
import { hostHtmlFrame, type HostHtmlFrameComponent } from "./host-frames";

const MAX_HTML_BYTES = 10 * 1024 * 1024;

type FileHandle = { size: number; watch(listener: () => void): () => void };
type PanelProps = {
  file: FileHandle;
  theme: { colors: { foreground: string; foregroundMuted: string; border: string } };
};
type UseFileText = (file: FileHandle) =>
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "error"; error: Error };

export function registerHtmlFilePanel(client: unknown) {
  if (Platform.OS !== "web" || !client || typeof client !== "object" ||
      !("addFilePanel" in client) || typeof client.addFilePanel !== "function") return;
  const Frame = hostHtmlFrame();
  if (!Frame || !("useFileText" in pluginClient) || typeof pluginClient.useFileText !== "function") return;
  const useFileText = pluginClient.useFileText as UseFileText;
  const unregister: () => void = client.addFilePanel({
    id: "html-preview",
    title: "Better Paseo HTML",
    icon: "FileText",
    files: { extensions: ["html", "htm"] },
    Component(props: PanelProps) {
      useHostLanguageVersion();
      const zh = hostLanguage() === "zh";
      const { file, theme } = props;
      const subscribe = useCallback((notify: () => void) => file.watch(notify), [file]);
      const tooLarge = useSyncExternalStore(subscribe, () => file.size > MAX_HTML_BYTES);
      if (tooLarge) {
        return <Text style={{ padding: 16, color: theme.colors.foregroundMuted }}>
          {zh ? "HTML 预览仅支持 10 MiB 以内的文件" : "HTML preview supports files up to 10 MiB."}
        </Text>;
      }
      return <HtmlContent {...props} Frame={Frame} useFileText={useFileText} zh={zh} />;
    },
  });
  return unregister;
}

function HtmlContent({ file, theme, Frame, useFileText, zh }: PanelProps & {
  Frame: HostHtmlFrameComponent;
  useFileText: UseFileText;
  zh: boolean;
}) {
  const state = useFileText(file);
  const [source, setSource] = useState(false);
  const { foreground, foregroundMuted, border } = theme.colors;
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
    {source
      ? <ScrollView style={{ flex: 1 }}><Text selectable {...selectionColorProps()} style={{ color: foreground, padding: 12, fontFamily: "monospace" }}>{state.text}</Text></ScrollView>
      : <Frame html={state.text} fill scrollEnabled testID="html-file-frame" />}
  </View>;
}
