import React from "react";
import { Text, View } from "react-native";
import { uploadImages } from "../../shared/upload-images";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { LocalImage } from "./markdown/render/local-image";

export function renderPromptImages(text: string, tokens: ExtendedThemeTokens, renderText: (body: string) => React.ReactNode) {
  const images = uploadImages(text);
  if (!images.length) return renderText(text);
  const imagePaths = images.map(image => image.path);
  const parts: React.ReactNode[] = [];
  let offset = 0;
  function appendText(body: string) {
    if (body.trim()) parts.push(<React.Fragment key={offset}>{renderText(body)}</React.Fragment>);
  }
  for (const image of images) {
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
