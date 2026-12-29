import React, { useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { useFileUrl, type PluginClientContext, type PluginFilePanelProps } from "@getpaseo/plugin/client";
import { DocumentFrame, Loading, type HtmlFrameHandle, type HtmlFrame } from "@getpaseo/plugin/client/ui";
import { space } from "../components/theme-tokens";
import { TYPE } from "../ui/tokens/typography";

export type HostHtmlFrameHandle = HtmlFrameHandle;
export type HostHtmlFrameComponent = typeof HtmlFrame;

/** Converts an SVG snippet into a self-contained HTML document suitable for `HtmlFrame`. */
export function wrapSvgHtml(svg: string, dark: boolean): string {
  const bg = dark ? "#141416" : "#ffffff";
  const fg = dark ? "#e5e5e7" : "#111113";
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    `<style>html,body{margin:0;padding:12px;background:${bg};color:${fg};display:flex;justify-content:center;align-items:center;min-height:100%;box-sizing:border-box;}svg{max-width:100%;height:auto;display:block;}</style>`,
    "</head><body>",
    svg,
    "</body></html>",
  ].join("");
}

/** Decodes a base64 PDF payload into a `blob:` URL (web only) and revokes it on unmount/change. */
export function usePdfBlobUrl(base64: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!base64 || Platform.OS !== "web" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      setUrl(null);
      return;
    }
    let objectUrl: string | null = null;
    try {
      const binary = globalThis.atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setUrl(objectUrl);
    } catch {
      setUrl(null);
    }
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [base64]);
  return url;
}

export function PdfFilePanel({ file, theme }: PluginFilePanelProps) {
  const state = useFileUrl(file);
  if (state.status === "loading") return <Loading />;
  if (state.status === "error") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: TYPE.label.size }}>{state.error.message}</Text>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }} testID="pdf-file-panel">
      <DocumentFrame url={state.url} testID="pdf-document-frame" />
    </View>
  );
}

export function registerPdfFilePanel(client: Pick<PluginClientContext, "addFilePanel">) {
  return client.addFilePanel({
    id: "pdf-preview",
    title: "PDF",
    icon: "FileText",
    files: { extensions: ["pdf"] },
    Component: PdfFilePanel,
  });
}
