import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { ImagePreview, MAX_IMAGE_THUMBNAIL_HEIGHT, thumbnailFrame } from "../../image-preview";
import { useNaturalImageSize } from "../../use-natural-image-size";
import { ImageViewer } from "../../image-viewer";
import { Glyph } from "../../glyph";
import { useImageFile, type ImageFile } from "../../../image-file";
import { useHostRpc } from "../../../debug/use-rpc";
import { imageRpc } from "../../../../shared/image-rpc";
import { radiusV2, space } from "../../theme-tokens";
import { useHomeDirectory } from "../../../state/home-directory";
import { PathContext } from "../../../ui/path-text";
import { formatPath, shortenHome } from "../../../paths/format-path";
import { useHover } from "../../../ui/use-hover";
import { useEnhancerPreferences } from "../../../preferences";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { FLOAT, FLOAT_EASE, floatHover, floatPressed, floatShadow } from "../../../ui/tokens/float";
import { edgeTone, floatEdge } from "../../../ui/edge";
import type { RenderContext } from "./context";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { CapsuleCells } from "../../../ui/capsule-cells";
import { useCopy } from "../../../ui/use-copy";
import { selectionColorProps } from "../../text-selection";
import { unselectable } from "../../selection";
import { ChatComposerContext, NoComposerContext, composerQuoteText } from "../../../ui/chat-composer";
import { dismissSelections, holdSelection } from "./selection-taps";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { nativeMenuProps } from "../../use-block-context-menu";
import { useShownImageUri } from "../../shown-image-uri";

export const ThumbnailPixelScale = createContext<number | null>(null);

type ImageContext = Pick<RenderContext, "tokens" | "imagePaths" | "onRevealPath">;

/** In place of an image on another machine: its path, which this machine cannot read. */
function foreignImage(zh: boolean): ImageFile {
  return { dataUri: null, width: null, height: null, bytes: null, error: zh ? "图片在另一台主机上，这里无法读取。" : "This image is on another host and cannot be read here." };
}

/** A paragraph's local image, drawn as a block between the surrounding prose. */
export function LocalImage({ path, context }: { path: string; context: ImageContext }) {
  const paths = useContext(PathContext);
  const hostImageRpc = useHostRpc(imageRpc);
  // Another machine's image: read through a host-targeted RPC when available; older hosts show the path card.
  const foreign = paths.foreign === true;
  const unreadableForeign = foreign && !(paths.remoteHostId && hostImageRpc);
  const reveal = foreign ? undefined : context.onRevealPath;
  const read = useImageFile(unreadableForeign ? undefined : path, paths.cwd ?? null);
  const { language } = useEnhancerPreferences();
  const file = useMemo(() => (unreadableForeign ? foreignImage(resolveLanguage(language) === "zh") : read), [unreadableForeign, language, read]);
  const fallbackHome = useHomeDirectory(paths.home === undefined && !paths.foreign);
  const home = paths.home ?? fallbackHome;
  const imagePaths = useMemo(() => ({ ...paths, home }), [paths, home]);
  return (
    <View style={context.imagePaths === undefined ? styles.frame : [styles.frame, styles.centered]}>
      <PathContext.Provider value={imagePaths}>
        {file?.importPath && file.importImage ? (
          <ImportImage key={file.importPath} path={shortenHome(file.importPath, home)} save={file.importImage}
            zh={resolveLanguage(language) === "zh"} tokens={context.tokens} />
        ) : context.imagePaths === undefined ? (
          <ImagePreview bleed path={path} file={file} tokens={context.tokens}
            onReveal={reveal ? () => reveal(path) : undefined} />
        ) : (
          <TimelineImage path={path} file={file} gallery={context.imagePaths} context={context} />
        )}
      </PathContext.Provider>
    </View>
  );
}

function ImportImage({ path, save, zh, tokens }: {
  path: string; save(): Promise<void>; zh: boolean; tokens: ImageContext["tokens"];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = zh ? "导入此图片并保留副本" : "Import image and keep a copy";
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await save();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  return <View style={{ maxWidth: "100%" }}>
    <Text style={{ color: tokens.foregroundMuted }}>{zh ? "工作区外的图片" : "Image outside the workspace"}</Text>
    <Text selectable {...selectionColorProps()} style={{ color: tokens.foreground }}>{path}</Text>
    <Pressable accessibilityRole="button" disabled={busy} onPress={confirm} testID="import-reply-image">
      <Text style={{ color: tokens.accent, paddingVertical: space.sm }}>{busy ? (zh ? "正在导入…" : "Importing…") : label}</Text>
    </Pressable>
    {error ? <Text style={{ color: tokens.foregroundMuted }}>{error}</Text> : null}
  </View>;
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
  // The viewer shows what the thumbnail shows: one blob URL for both when the data URI needs one.
  const shownUri = useShownImageUri(file?.dataUri ?? undefined);
  const shownLoaded = useShownImageUri(activePath === path ? undefined : loaded?.dataUri ?? undefined);
  const activeUri = activePath === path ? shownUri : shownLoaded;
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
  // iOS and Android: a long press opens Copy path and Quote over the image,
  // as a right click on the block does on web; a tap anywhere in Markdown drops it.
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEffect(() => (menuOpen ? holdSelection("block", closeMenu) : undefined), [menuOpen, closeMenu]);

  function open() {
    if (menuOpen) { closeMenu(); return; }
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

  const scale = useContext(ThumbnailPixelScale);
  const natural = useNaturalImageSize(scale === null ? undefined : shownUri, file?.width, file?.height);
  const pixelScale = scale ?? 1;
  const measuring = scale !== null && !natural;
  const frame = natural
    ? thumbnailFrame(natural.width / pixelScale, natural.height / pixelScale, MAX_IMAGE_THUMBNAIL_HEIGHT)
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
  return (
    <>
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
            <View testID="timeline-image-frame" {...nativeMenuProps} style={[styles.thumbnail, { borderColor: tokens.v2.border }]}>
              <Pressable {...(Platform.OS === "web" ? undefined : hoverProps)} accessibilityLabel={openLabel} accessibilityRole="button" onPress={open}
                onLongPress={Platform.OS === "web" ? undefined : () => { dismissSelections(); setMenuOpen(true); }}
                onFocus={Platform.OS === "web" ? (event) => {
                  const node = event.currentTarget as unknown as HTMLElement;
                  setKeyFocused(node.matches(":focus-visible"));
                } : undefined}
                onBlur={() => setKeyFocused(false)} style={[styles.fill, Platform.OS === "web" && styles.zoomCursor]}>
                <Image source={{ uri: shownUri }} resizeMode={measuring ? "center" : "contain"}
                  style={[styles.fill, measuring && { transform: [{ scale: 1 / pixelScale }] }]} accessibilityLabel={path} />
              </Pressable>
            </View>
            {showExpand ? (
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
            {menuOpen ? <ImageMenu path={formatPath(path, paths).absolutePath} tokens={tokens} dismiss={closeMenu} /> : null}
          </>
        ) : (
          <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: tokens.typography.block.meta.size }}>
            {file ? file.error ?? toolbarLabel("The image could not be read.", language) : toolbarLabel("Reading the file…", language)}
          </Text>
        )}
      </View>
      {selection && activePath !== undefined ? (
        <ImageViewer open onClose={() => setSelection(null)} uri={activeUri ?? ""}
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

/**
 * The long-press menu: the image's path to the clipboard, or into the message
 * box. Plugins on a phone can neither attach an image to the composer nor put
 * one on the clipboard, and the agent reads the file from its path.
 */
export function ImageMenu({ path, tokens, dismiss }: { path: string; tokens: ImageContext["tokens"]; dismiss(): void }) {
  const { copy } = useCopy();
  const toast = useToast();
  const composer = useContext(ChatComposerContext);
  const noComposer = useContext(NoComposerContext);
  const { language } = useEnhancerPreferences();
  const entry = (key: string, icon: "Copy" | "TextQuote", label: string, onPress: () => void) => (
    <Pressable key={key} testID={key} accessibilityRole="button" accessibilityLabel={toolbarLabel(label, language)} onPress={onPress}
      style={({ pressed }) => [styles.menuEntry, pressed && { backgroundColor: floatPressed(tokens) }]}>
      <Icon name={icon} size={FLOAT.iconSize} color={tokens.foregroundMuted} />
      <Text selectable={false} style={[unselectable, styles.menuLabel, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
        {toolbarLabel(label, language)}
      </Text>
    </Pressable>
  );
  // A press on the menu is its own: the Markdown view would take it for a tap elsewhere and drop the menu.
  const own = (event: { stopPropagation(): void }) => event.stopPropagation();
  return (
    <View testID="timeline-image-menu" onTouchStart={own} onTouchEnd={own}
      style={[styles.menu, tokens.v2.elevation.overlay, { backgroundColor: tokens.surface0, borderColor: tokens.v2.border }]}>
      <CapsuleCells tokens={tokens}>
        {[
          entry("timeline-image-copy-path", "Copy", "Copy path", () => {
            void copy(path, { feedback: "toast", label: "Copy path" }).then((ok) => { if (ok) dismiss(); });
          }),
          noComposer ? null : entry("timeline-image-quote", "TextQuote", "Quote", () => {
            if (composer?.appendText(composerQuoteText(path))) {
              toast.show(toolbarLabel("Quoted in the message box", language));
              dismiss();
            } else {
              void copy(path, { feedback: "toast", label: "Copy path" }).then((ok) => { if (ok) dismiss(); });
            }
          }),
        ]}
      </CapsuleCells>
    </View>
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
  centered: { alignItems: "center" },
  wrapper: { position: "relative", overflow: "visible" },
  thumbnail: { width: "100%", height: "100%", borderRadius: radiusV2.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  unmeasured: { width: "100%", height: MAX_IMAGE_THUMBNAIL_HEIGHT },
  fill: { width: "100%", height: "100%" },
  zoomCursor: { cursor: "zoom-in" } as unknown as ViewStyle,
  // The selection capsule's frame (`selection-capsule.tsx`), at the image's top-right corner.
  menu: {
    position: "absolute", top: space.sm, right: space.sm, zIndex: 2,
    height: FLOAT.touchHeight, borderWidth: 1, borderRadius: FLOAT.capsuleRadius, padding: FLOAT.inset, flexDirection: "row", gap: FLOAT.inset,
  },
  menuEntry: { minWidth: 64, paddingHorizontal: 14, borderRadius: FLOAT.cellRadius, flexDirection: "row", gap: FLOAT.iconText, justifyContent: "center", alignItems: "center" },
  menuLabel: { fontSize: 13, fontWeight: "500" },
  expand: {
    position: "absolute", width: FLOAT.control, height: FLOAT.control,
    borderRadius: radiusV2.menu, alignItems: "center", justifyContent: "center",
    ...(Platform.OS === "web" ? ({ cursor: "pointer" } as ViewStyle) : null),
  },
});
