import React, { useState } from "react";
import { Image, Platform, Pressable, Text } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { ImageViewer } from "../components/image-viewer";
import { useThemeTokens, type ExtendedThemeTokens } from "../components/theme-tokens";
import { resolveLanguage } from "../i18n/settings-strings";
import { IMAGE_EXTENSIONS } from "../image-file";
import { useEnhancerPreferences } from "../preferences";
import { hostHtmlFrame, resolveUseFileUrl } from "./host-frames";
import { registerDocumentPanel } from "./text-file-panel";

function Picture({ uri, path, tokens, zh }: {
  uri: string; path: string; tokens: ExtendedThemeTokens; zh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = path.split(/[\\/]/).pop() || path;
  if (failed) return <Text style={{ padding: 16, color: tokens.foregroundMuted }}>
    {zh ? "无法加载图片，请检查文件或设备是否支持此格式" : "Could not load image. Check the file or device format support."}
  </Text>;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} style={{ flex: 1 }} onPress={() => setOpen(true)}>
      <Image source={{ uri }} resizeMode="contain" style={{ width: "100%", height: "100%" }} onError={() => setFailed(true)} />
    </Pressable>
    {open && <ImageViewer open onClose={() => setOpen(false)} uri={uri} width={null} height={null}
      label={label} path={path} tokens={tokens} />}
  </>;
}

export function registerImageFilePanel(client: unknown) {
  if (!client || typeof client !== "object" || !("addFilePanel" in client) ||
      typeof client.addFilePanel !== "function") return;
  const useFileUrl = resolveUseFileUrl();
  if (!useFileUrl) return;
  const web = Platform.OS === "web";
  const removeImage = client.addFilePanel({
    id: "image-preview", title: "Better Paseo Image", icon: "Image",
    files: { extensions: [...IMAGE_EXTENSIONS].filter(ext => web || ext !== "svg") },
    Component({ file, theme }: { file: { path: string }; theme: PluginTheme }) {
      const preferences = useEnhancerPreferences();
      const tokens = useThemeTokens(theme, preferences);
      const zh = resolveLanguage(preferences.language) === "zh";
      const state = useFileUrl(file);
      if (state.status !== "ready") return <Text style={{ padding: 16, color: tokens.foregroundMuted }}>
        {state.status === "error" ? state.error.message : zh ? "正在加载…" : "Loading…"}
      </Text>;
      return <Picture key={state.url} uri={state.url} path={file.path} tokens={tokens} zh={zh} />;
    },
  });
  // Native Image cannot decode SVG. Use an image document to keep SVG scripts inert.
  const Frame = hostHtmlFrame();
  const removeSvg = !web && Frame ? registerDocumentPanel(client, {
    id: "svg-preview", title: "Better Paseo SVG", files: { extensions: ["svg"] },
    Content({ text }) {
      return <Frame fill scrollEnabled html={`<!doctype html><style>body{margin:0}img{width:100%;height:100vh;object-fit:contain}</style><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}">`} />;
    },
  }) : undefined;
  return () => {
    removeImage?.();
    removeSvg?.();
  };
}
