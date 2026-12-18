import React from "react";
import { Text, View } from "react-native";
import { uploadImages, type UploadedImageRef } from "../../shared/upload-images";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { LocalImage } from "./markdown/render/local-image";

export function renderPromptImages(
  text: string,
  tokens: ExtendedThemeTokens,
  renderText: (body: string) => React.ReactNode,
  attached?: readonly UploadedImageRef[],
) {
  const inline = uploadImages(text);
  const inlinePaths = new Set(inline.map(image => image.path));
  const extra = (attached ?? []).filter(image => !inlinePaths.has(image.path));
  if (!inline.length && !extra.length) return text.trim() ? renderText(text) : null;
  const imagePaths = [...extra.map(image => image.path), ...inline.map(image => image.path)];
  const parts: React.ReactNode[] = [];
  for (const image of extra) {
    parts.push(
      <View key={`attached:${image.path}`} style={{ marginVertical: 4 }}>
        <LocalImage path={image.path} context={{ tokens, imagePaths }} />
        <Text numberOfLines={1} style={{ color: tokens.foregroundMuted, fontSize: tokens.typography.block.meta.size }}>{image.name}</Text>
      </View>,
    );
  }
  if (!inline.length) {
    if (text.trim()) parts.push(<React.Fragment key="body">{renderText(text)}</React.Fragment>);
    return parts;
  }
  let offset = 0;
  function appendText(body: string) {
    if (body.trim()) parts.push(<React.Fragment key={offset}>{renderText(body)}</React.Fragment>);
  }
  for (const image of inline) {
    appendText(text.slice(offset, image.start).trimEnd());
    parts.push(
      <View key={image.start + image.name} style={{ marginVertical: 4 }}>
        <LocalImage path={image.path} context={{ tokens, imagePaths }} />
        <Text numberOfLines={1} style={{ color: tokens.foregroundMuted, fontSize: tokens.typography.block.meta.size }}>{image.name}</Text>
      </View>,
    );
    offset = image.end;
  }
  appendText(text.slice(offset).trimStart());
  return parts;
}

