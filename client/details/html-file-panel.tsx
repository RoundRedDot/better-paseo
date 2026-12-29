import React, { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { selectionColorProps } from "../components/text-selection";
import { useFileText, type PluginClientContext, type PluginFilePanelProps as PanelProps } from "@getpaseo/plugin/client";
import { hostLanguage, useHostLanguageVersion } from "../i18n/host-language";
import { HtmlFrame } from "@getpaseo/plugin/client/ui";

const MAX_HTML_BYTES = 20 * 1024 * 1024;

export function registerHtmlFilePanel(client: Pick<PluginClientContext, "addFilePanel">) {
  return client.addFilePanel({
    id: "html-preview",
    title: "HTML",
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
          {zh ? "HTML 预览仅支持 20 MiB 以内的文件" : "HTML preview supports files up to 20 MiB."}
        </Text>;
      }
      return <HtmlContent {...props} zh={zh} />;
    },
  });
}

function HtmlContent({ file, theme, zh }: PanelProps & { zh: boolean }) {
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
      : <HtmlFrame html={state.text} fill scrollEnabled testID="html-file-frame" />}
  </View>;
}
