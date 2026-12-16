import React, { useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import * as pluginClient from "@getpaseo/plugin/client";
import * as pluginUi from "@getpaseo/plugin/client/ui";
import { space } from "../components/theme-tokens";
import { TYPE } from "../ui/tokens/typography";

export interface HostHtmlFrameHandle {
  postMessage(message: unknown): void;
}

export interface HostHtmlFrameProps {
  ref?: React.Ref<HostHtmlFrameHandle>;
  html: string;
  autoHeight?: boolean | { min?: number; max?: number };
  height?: number;
  fill?: boolean;
  scrollEnabled?: boolean;
  active?: boolean;
  testID?: string;
  csp?: { resourceDomains?: string[]; connectDomains?: string[] };
  onMessage?: (value: unknown) => void;
  onLoad?: () => void;
  onError?: (error: { type: string; message: string }) => void;
  onContentHeight?: (event: { height: number }) => void;
}

export interface HostDocumentFrameProps {
  url: string;
  testID?: string;
}

export type HostHtmlFrameComponent = React.ComponentType<HostHtmlFrameProps>;
export type HostDocumentFrameComponent = React.ComponentType<HostDocumentFrameProps>;

function asComponent<P>(value: unknown): React.ComponentType<P> | null {
  if (typeof value === "function") return value as React.ComponentType<P>;
  if (typeof value === "object" && value !== null && "$$typeof" in value) return value as React.ComponentType<P>;
  return null;
}

/** Resolves Paseo 0.21+ `HtmlFrame` from `@getpaseo/plugin/client/ui`, or null on older hosts. */
export function hostHtmlFrame(): HostHtmlFrameComponent | null {
  if (!("HtmlFrame" in pluginUi)) return null;
  const uiModule: Record<string, unknown> = pluginUi;
  return asComponent<HostHtmlFrameProps>(uiModule.HtmlFrame);
}

/** Resolves Paseo 0.21+ `DocumentFrame` from `@getpaseo/plugin/client/ui`, or null on older hosts. */
export function hostDocumentFrame(): HostDocumentFrameComponent | null {
  if (!("DocumentFrame" in pluginUi)) return null;
  const uiModule: Record<string, unknown> = pluginUi;
  return asComponent<HostDocumentFrameProps>(uiModule.DocumentFrame);
}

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

/** Paseo `useFileUrl` hook for `addFilePanel` components. */
type FileUrlState = { status: "loading" } | { status: "ready"; url: string } | { status: "error"; error: Error };
type FileHandleLike = { path?: string; url?: () => Promise<string>; watch?: (cb: (e: { type: string }) => void) => () => void };

function useFallbackFileUrl(_file: FileHandleLike): FileUrlState {
  return { status: "error", error: new Error("PDF preview is unavailable on this Paseo host.") };
}

let pdfFilePanelRegistered = false;

export function isPdfFilePanelRegistered(): boolean {
  return pdfFilePanelRegistered;
}

export function resolveUseFileUrl(): ((file: FileHandleLike) => FileUrlState) | null {
  if (!("useFileUrl" in pluginClient)) return null;
  const clientModule: Record<string, unknown> = pluginClient;
  const candidate = clientModule.useFileUrl;
  return typeof candidate === "function" ? (candidate as (file: FileHandleLike) => FileUrlState) : null;
}

/** Plugin file panel (`addFilePanel`) for workspace `.pdf` files rendered through Paseo's `DocumentFrame`. */
export function PdfFilePanel({ file, theme }: { file: FileHandleLike; theme?: { colors?: { foregroundMuted?: string } } }) {
  const DocumentFrame = hostDocumentFrame();
  const uiModule: Record<string, unknown> = pluginUi;
  const Loading = "Loading" in pluginUi ? asComponent<Record<string, never>>(uiModule.Loading) : null;
  const useFileUrlHook = resolveUseFileUrl() ?? useFallbackFileUrl;
  const state = useFileUrlHook(file);
  const muted = theme?.colors?.foregroundMuted ?? "#666";
  if (!DocumentFrame) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg }}>
        <Text style={{ color: muted, fontSize: TYPE.label.size }}>PDF preview is unavailable on this Paseo host.</Text>
      </View>
    );
  }
  if (state.status === "loading") {
    return Loading ? <Loading /> : (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg }}>
        <Text style={{ color: muted, fontSize: TYPE.label.size }}>Loading…</Text>
      </View>
    );
  }
  if (state.status === "error") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg }}>
        <Text style={{ color: muted, fontSize: TYPE.label.size }}>{state.error.message}</Text>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }} testID="pdf-file-panel">
      <DocumentFrame url={state.url} testID="pdf-document-frame" />
    </View>
  );
}

/** Registers the PDF `DocumentFrame` file panel when the host exposes `addFilePanel`. */
interface FilePanelHost {
  addFilePanel(contribution: {
    id: string;
    title: string;
    icon?: string;
    files: { extensions: string[] };
    Component: React.ComponentType<{ file: FileHandleLike; theme?: { colors?: { foregroundMuted?: string } } }>;
  }): () => void;
}

function isFilePanelHost(client: unknown): client is FilePanelHost {
  return Boolean(client && typeof client === "object" && "addFilePanel" in client && typeof client.addFilePanel === "function");
}

export function registerPdfFilePanel(client: unknown): (() => void) | undefined {
  if (!isFilePanelHost(client)) return undefined;
  if (!hostDocumentFrame() || !resolveUseFileUrl()) return undefined;
  const cleanup = client.addFilePanel({
    id: "pdf-preview",
    title: "PDF",
    icon: "FileText",
    files: { extensions: ["pdf"] },
    Component: PdfFilePanel,
  });
  pdfFilePanelRegistered = true;
  return () => {
    pdfFilePanelRegistered = false;
    cleanup();
  };
}
