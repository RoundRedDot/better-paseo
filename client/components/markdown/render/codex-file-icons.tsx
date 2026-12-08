import React from "react";
import { View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { mix, type ExtendedThemeTokens } from "../../theme-tokens";
import { FILE_ICON_BOX } from "./codex-metrics";

const FILE = '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>';

const glyphs = {
  pdf: FILE + '<rect x="7" y="13" width="10" height="5.5" rx="1.25" fill="currentColor" stroke="none"/>',
  document: FILE + '<path d="M8 13h8m-8 3h8m-8 3h5"/>',
  spreadsheet: FILE + '<rect x="7.75" y="11.75" width="8.5" height="7.5" rx="1"/><path d="M7.75 15.5h8.5M12 11.75v7.5"/>',
  presentation: FILE + '<path d="M8 19v-2.5m4 2.5v-6.5m4 6.5v-4"/>',
  image: FILE + '<circle cx="9.5" cy="11.5" r="1.5"/><path d="m20 17-2.3-2.3a1.6 1.6 0 0 0-2.26 0L9 22"/>',
  archive: FILE + '<path d="M11 5v1m0 2v1m0 2v1m0 2v1"/><circle cx="11" cy="18" r="1.5"/>',
  text: FILE + '<path d="M9 13v-1h6v1M12 12v6.5m-1.25 0h2.5"/>',
  video: FILE + '<path d="M10 12.2v5.6a.5.5 0 0 0 .76.43l4.5-2.8a.5.5 0 0 0 0-.86l-4.5-2.8a.5.5 0 0 0-.76.43Z"/>',
  audio: FILE + '<circle cx="10" cy="17.5" r="1.75"/><path d="M11.75 17.5V11.5l3.25 1"/>',
  file: FILE,
};

export type FileGlyph = keyof typeof glyphs;

// Use the label and identity colours from the design system without importing the Tasks bundle.
const colors: Partial<Record<FileGlyph, readonly [label: string, identity: string]>> = {
  pdf: ["#d88381", "#b06260"],
  document: ["#7ba1d5", "#5179b0"],
  spreadsheet: ["#6cae96", "#388068"],
  presentation: ["#cc8f64", "#a4673a"],
  image: ["#a392d5", "#7a6aa8"],
  archive: ["#b29d64", "#8f7838"],
  video: ["#d87da3", "#b05c80"],
  audio: ["#6cacab", "#368080"],
};

export function CodexFileIcon({ kind, tokens }: { kind: FileGlyph | "missing" | "link"; tokens: ExtendedThemeTokens }) {
  const palette = kind === "missing" || kind === "link" ? undefined : colors[kind];
  const color = palette ? (tokens.isDark ? palette[0] : mix(palette[1], tokens.foreground, 0.2)) : tokens.foregroundMuted;
  const fill = palette ? mix(tokens.surface0, palette[0], tokens.isDark ? 0.2 : 0.12) : tokens.v2.surface2;
  return <View testID={`codex-file-icon-${kind}`} style={{
    width: FILE_ICON_BOX, height: FILE_ICON_BOX, borderRadius: 6, alignItems: "center", justifyContent: "center",
    backgroundColor: kind === "missing" ? "transparent" : fill,
    borderWidth: kind === "missing" ? 1 : 0, borderColor: tokens.v2.border,
  }}>
    {kind === "missing" || kind === "link"
      ? <Icon name={kind === "missing" ? "FileX" : "Globe"} size={16} color={color} />
      : <Icon icon={{ svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${glyphs[kind]}</svg>` }} size={16} color={color} />}
  </View>;
}
