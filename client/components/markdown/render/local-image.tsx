import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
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
import { FLOAT, FLOAT_EASE, floatHover, floatPressed, floatShadow } from "../../../ui/tokens/float";
import { edgeTone, floatEdge } from "../../../ui/edge";
import type { RenderContext } from "./context";
import { TimelineCardToolbar, timelineCardSurface } from "../../../ui/timeline-card";
import { ToolbarButton } from "../../../ui/toolbar-button";
import { CODE_HEADER_HEIGHT } from "../../syntax-highlight";
type ImageContext = Pick<RenderContext, "tokens" | "imagePaths" | "onRevealPath" | "replyGutter">;

/** A paragraph's local image, drawn as a block between the surrounding prose. */
export function LocalImage({ path, context }: { path: string; context: ImageContext }) {
  const reveal = context.onRevealPath;
  const paths = useContext(PathContext);
  const file = useImageFile(path, paths.cwd ?? null);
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
  const loaded = useImageFile(activePath === path ? undefined : activePath, paths.cwd ?? null);
  const activeFile = activePath === path ? file : loaded;
  const hoverRef = useRef<View>(null);
  const { hovered, hoverProps } = useHover(hoverRef);
  const { hovered: buttonHovered, hoverProps: buttonHoverProps } = useHover();
  const [keyFocused, setKeyFocused] = useState(false);
  const showExpand = hovered || keyFocused;
  useEffect(() => {
    if (!showExpand) buttonHoverProps.onHoverOut();
  }, [showExpand, buttonHoverProps]);
  const buttonHighlight = showExpand && buttonHovered;
  const openLabel = toolbarLabel("Open the image full screen", language);
  const uri = file?.dataUri;
  const timelineCard = context.replyGutter !== undefined;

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
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const tightWidth = Boolean((file?.width && file.width < EXPAND_FIT_SIZE) || (frameSize && frameSize.width < EXPAND_FIT_SIZE));
  const tightHeight = Boolean((file?.height && file.height < EXPAND_FIT_SIZE) || (frameSize && frameSize.height < EXPAND_FIT_SIZE));
  const expandEdge = floatEdge(
    edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark),
    Platform.OS === "web" ? floatShadow(tokens, buttonHighlight) : null,
  );
  const expandPosition: ViewStyle = tightWidth || tightHeight
    ? {
        ...(tightWidth ? { left: "50%" } : { right: space.xs }),
        ...(tightHeight ? { top: "50%" } : { top: space.sm }),
        transform: [
          ...(tightWidth ? [{ translateX: -(FLOAT.control / 2) }] : []),
          ...(tightHeight ? [{ translateY: -(FLOAT.control / 2) }] : []),
        ],
      }
    : { right: space.sm, top: space.sm };
  const Frame = timelineCard && uri ? View : React.Fragment;
  const frameProps = timelineCard && uri ? { style: [timelineCardSurface(tokens), { paddingBottom: space.xs }] } : {};
  const bodyProps = timelineCard && uri ? { style: { paddingHorizontal: space.md } } : {};
  return (
    <Frame {...frameProps}>
      {timelineCard && uri ? <TimelineCardToolbar title={toolbarLabel("Image", language)} tokens={tokens} height={CODE_HEADER_HEIGHT}>
        <ToolbarButton timelineAction icon="Maximize2" label={openLabel} tokens={tokens} onPress={open} />
      </TimelineCardToolbar> : null}
      <Frame {...bodyProps}>
      <View
        ref={hoverRef}
        testID="timeline-image-wrapper"
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setFrameSize((previous) => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
        }}
        style={uri ? [styles.wrapper, frame] : undefined}
      >
        {uri ? (
          <>
            <View testID="timeline-image-frame" style={[styles.thumbnail, { borderColor: tokens.v2.border }]}>
              <Pressable {...(Platform.OS === "web" ? undefined : hoverProps)} accessibilityLabel={openLabel} accessibilityRole="button" onPress={open}
                onFocus={Platform.OS === "web" ? (event) => {
                  const node = event.currentTarget as unknown as HTMLElement;
                  setKeyFocused(node.matches(":focus-visible"));
                } : undefined}
                onBlur={() => setKeyFocused(false)} style={[styles.fill, Platform.OS === "web" && styles.zoomCursor]}>
                <Image source={{ uri }} resizeMode="contain" style={styles.fill} accessibilityLabel={path} />
              </Pressable>
            </View>
            {showExpand && !timelineCard ? (
              <Pressable
                testID="timeline-image-expand"
                accessibilityLabel={openLabel}
                accessibilityRole="button"
                focusable={false}
                onHoverIn={Platform.OS === "web" ? buttonHoverProps.onHoverIn : () => {
                  buttonHoverProps.onHoverIn();
                  hoverProps.onHoverIn();
                }}
                onHoverOut={Platform.OS === "web" ? buttonHoverProps.onHoverOut : () => {
                  buttonHoverProps.onHoverOut();
                  hoverProps.onHoverOut();
                }}
                onPress={open}
                style={({ pressed }) => [
                  styles.expand,
                  expandPosition,
                  { backgroundColor: tokens.surface0, ...expandEdge },
                  Platform.OS === "web" && EXPAND_MOTION,
                  pressed && { backgroundColor: floatPressed(tokens) },
                  !pressed && buttonHighlight && { backgroundColor: floatHover(tokens) },
                ]}>
                <Glyph name="Maximize" size={FLOAT.iconSize} color={tokens.foregroundMuted} />
              </Pressable>
            ) : null}
          </>
        ) : (
          <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: tokens.typography.block.meta.size }}>
            {file ? file.error ?? toolbarLabel("The image could not be read.", language) : toolbarLabel("Reading the file…", language)}
          </Text>
        )}
      </View>
      </Frame>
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
    </Frame>
  );
}

/** Smallest thumbnail side that fits the floating button with its standard corner inset. */
const EXPAND_FIT_SIZE = FLOAT.control + space.sm * 2;

const EXPAND_MOTION = {
  transitionProperty: "background-color, box-shadow",
  transitionDuration: "100ms, 180ms",
  transitionTimingFunction: FLOAT_EASE.out,
} as ViewStyle;

const styles = StyleSheet.create({
  frame: { marginVertical: space.sm },
  wrapper: { position: "relative", overflow: "visible" },
  thumbnail: { width: "100%", height: "100%", borderRadius: radiusV2.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  unmeasured: { width: "100%", height: MAX_IMAGE_THUMBNAIL_HEIGHT },
  fill: { width: "100%", height: "100%" },
  zoomCursor: { cursor: "zoom-in" } as unknown as ViewStyle,
  expand: {
    position: "absolute", width: FLOAT.control, height: FLOAT.control,
    borderRadius: radiusV2.menu, alignItems: "center", justifyContent: "center",
    ...(Platform.OS === "web" ? ({ cursor: "pointer" } as ViewStyle) : null),
  },
});
