import React, { useContext, useMemo, useRef, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { ImagePreview, MAX_IMAGE_THUMBNAIL_HEIGHT, thumbnailFrame } from "../../image-preview";
import { ImageViewer } from "../../image-viewer";
import { Glyph } from "../../glyph";
import { useImageFile } from "../../../image-file";
import { radiusV2, space } from "../../theme-tokens";
import { useHomeDirectory } from "../../../state/home-directory";
import { PathContext } from "../../../ui/path-text";
import { formatPath } from "../../../paths/format-path";
import { useHover } from "../../../ui/use-hover";
import { useEnhancerPreferences } from "../../../preferences";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import type { RenderContext } from "./context";

type ImageContext = Pick<RenderContext, "tokens" | "imagePaths" | "onRevealPath">;

/** A paragraph's local image, drawn as a block between the surrounding prose. */
export function LocalImage({ path, context }: { path: string; context: ImageContext }) {
  const file = useImageFile(path, null);
  const reveal = context.onRevealPath;
  const paths = useContext(PathContext);
  const fallbackHome = useHomeDirectory(paths.home === undefined);
  const home = paths.home ?? fallbackHome;
  const imagePaths = useMemo(() => ({ ...paths, home }), [paths, home]);
  return (
    <View style={styles.frame}>
      <PathContext.Provider value={imagePaths}>
        {context.imagePaths === undefined ? (
          <ImagePreview bleed path={path} file={file} tokens={context.tokens}
            onReveal={reveal ? () => reveal(path) : undefined} />
        ) : (
          <TimelineImage path={path} file={file} gallery={context.imagePaths} context={context} />
        )}
      </PathContext.Provider>
    </View>
  );
}

function TimelineImage({ path, file, gallery, context }: {
  path: string;
  file: ReturnType<typeof useImageFile>;
  gallery: readonly string[];
  context: ImageContext;
}) {
  const { tokens, onRevealPath } = context;
  const { language } = useEnhancerPreferences();
  const paths = useContext(PathContext);
  const [selection, setSelection] = useState<{ paths: readonly string[]; index: number } | null>(null);
  const activePath = selection?.paths[selection.index];
  const loaded = useImageFile(activePath === path ? undefined : activePath, null);
  const activeFile = activePath === path ? file : loaded;
  const hoverRef = useRef<View>(null);
  const { hovered, hoverProps } = useHover(hoverRef);
  const [keyFocused, setKeyFocused] = useState(false);
  const openLabel = toolbarLabel("Open the image full screen", language);
  const uri = file?.dataUri;

  function open() {
    const index = gallery.indexOf(path);
    setSelection(index < 0 ? { paths: [path], index: 0 } : { paths: gallery, index });
  }

  function move(offset: number) {
    setSelection((current) => {
      if (!current) return current;
      const index = current.index + offset;
      if (index < 0 || index >= current.paths.length) return current;
      return { paths: current.paths, index };
    });
  }

  const frame = file?.width && file.height
    ? thumbnailFrame(file.width, file.height, MAX_IMAGE_THUMBNAIL_HEIGHT)
    : styles.unmeasured;
  return (
    <>
      <View ref={hoverRef} style={uri ? [styles.thumbnail, frame, { borderColor: tokens.v2.border }] : undefined}>
        {uri ? (
          <>
            <Pressable {...(Platform.OS === "web" ? undefined : hoverProps)} accessibilityLabel={openLabel} accessibilityRole="button" onPress={open}
              onFocus={Platform.OS === "web" ? (event) => {
                const node = event.currentTarget as unknown as HTMLElement;
                setKeyFocused(node.matches(":focus-visible"));
              } : undefined}
              onBlur={() => setKeyFocused(false)} style={styles.fill}>
              <Image source={{ uri }} resizeMode="contain" style={styles.fill} accessibilityLabel={path} />
            </Pressable>
            {hovered || keyFocused ? (
              <Pressable {...(Platform.OS === "web" ? undefined : hoverProps)} accessibilityLabel={openLabel} accessibilityRole="button" focusable={false}
                onPress={open} style={[styles.expand, { backgroundColor: tokens.surface0, borderColor: tokens.v2.border }]}>
                <Glyph name="Maximize" size={16} color={tokens.foreground} />
              </Pressable>
            ) : null}
          </>
        ) : (
          <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: tokens.typography.block.meta.size }}>
            {file ? file.error ?? toolbarLabel("The image could not be read.", language) : toolbarLabel("Reading the file…", language)}
          </Text>
        )}
      </View>
      {selection && activePath !== undefined ? (
        <ImageViewer open onClose={() => setSelection(null)} uri={activeFile?.dataUri ?? ""}
          width={activeFile?.width ?? null} height={activeFile?.height ?? null} label={activePath} tokens={tokens}
          path={formatPath(activePath, paths).absolutePath}
          onReveal={onRevealPath ? () => onRevealPath(activePath) : undefined}
          message={activeFile?.dataUri ? undefined : activeFile ? activeFile.error ?? "The image could not be read." : "Reading the file…"}
          navigation={selection.paths.length > 1 ? {
            previous: selection.index > 0 ? () => move(-1) : undefined,
            next: selection.index < selection.paths.length - 1 ? () => move(1) : undefined,
          } : undefined} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  frame: { marginVertical: space.sm },
  thumbnail: { position: "relative", borderRadius: radiusV2.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  unmeasured: { width: "100%", height: MAX_IMAGE_THUMBNAIL_HEIGHT },
  fill: { width: "100%", height: "100%" },
  expand: {
    position: "absolute", right: space.sm, top: space.sm, width: 28, height: 28,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radiusV2.block, alignItems: "center", justifyContent: "center",
  },
});
