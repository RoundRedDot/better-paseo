import React, { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginIcon } from "@getpaseo/plugin/client";
import { type ExtendedThemeTokens } from "../../theme-tokens";
import { unselectable } from "../../selection";
import { useCopy } from "../../../ui/use-copy";
import { useHover } from "../../../ui/use-hover";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import { useReducedMotion } from "../../../ui/use-reduced-motion";
import { easing, motionDuration } from "../../../ui/tokens/motion";
import { FLOAT, FLOAT_EASE, floatHover, floatPressed, floatShadow } from "../../../ui/tokens/float";
import { canCopyImage, copyElementImage } from "../../../ui/element-image";
import { ToolbarButton, ToolbarCopyButton, ToolbarItem } from "../../../ui/toolbar-button";
import { TimelineCardToolbar } from "../../../ui/timeline-card";
import { CODE_HEADER_HEIGHT } from "../../syntax-highlight";
import { CapsuleCells } from "../../../ui/capsule-cells";
import { UI_SCALE } from "../../../ui/tokens/typography";
import { getEnhancerPreferences, useEnhancerPreferences } from "../../../preferences";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { bindTouchDismiss, suppressTouchCallout, webLayoutWidth } from "../../../web";
import { ChatComposerContext, composerQuoteText } from "../../../ui/chat-composer";
import { insertIntoComposer } from "../../selection-actions";
import { SelectionTranslationContext, useSelectionTranslation, type SelectionTranslationScopeValue } from "../../../translation/selection";
import { useTranslationSettingsState } from "../../../translation/settings-store";
import { SelectionTranslationPanel, TranslationSheet, TRANSLATE_ICON } from "../../../translation/ui";
import { WebMessageTranslation } from "../../../translation/message-button";
import { edgeTone, floatEdge } from "../../../ui/edge";

/** The selected cells' copy, how to drop them, and which outside presses keep them. */
export interface TableSelected {
  text: string;
  translationText(): string;
  imageRows(): readonly HTMLElement[];
  dismiss(): void;
  /** A press that adds to the selection rather than leaving it. */
  keeps?(event: PointerEvent): boolean;
}

type TableImageWriter = (rows?: readonly HTMLElement[]) => Promise<void>;

export const COPY_MARKDOWN_LABEL = "Copy as Markdown";
export const COPY_IMAGE_LABEL = "Copy as image";
export const QUOTE_LABEL = "Quote";
export const TRANSLATE_TABLE_LABEL = "Translate table";
const ENTRY_INSET = 1;

/**
 * The copy control at a table's corner, a rounded square like the selection
 * bar's frame. On web it opens to the right into three entries, the Markdown
 * source, a picture of the table as drawn, and Quote, which puts the Markdown
 * into the chat's message box on its own lines: under a pointer while hovered,
 * on a touch screen after a long press. The first entry sits where the icon
 * was, so a click or a tap without a pause still copies the Markdown. Native
 * keeps the single button. The selection menu adds the same image action on web.
 */
function TableCopyMenuBody({ source, frame, tokens, selected, toolbar = false }: {
  /** The table's Markdown, read when pressed so a streaming table copies its latest rows; one callback for the table's life. */
  source: () => string;
  /** The table's frame; on web its DOM element. */
  frame: RefObject<View | null>;
  tokens: ExtendedThemeTokens;
  selected?: TableSelected;
  toolbar?: boolean;
}) {
  const { hover } = useInputCapabilities();
  const copyImage = useCallback<TableImageWriter>(async (rows) => {
    const element = frame.current as unknown as HTMLElement | null;
    if (!element) throw new Error("The table is not on screen");
    await copyElementImage(element, { background: tokens.surface0, ...(rows ? { children: rows } : {}) });
  }, [frame, tokens.surface0]);
  const imageAvailable = Platform.OS === "web" && canCopyImage();
  const control = (translate?: () => void) => {
    if (toolbar) return <TableToolbar source={source} frame={frame} tokens={tokens} translate={translate} writeImage={imageAvailable ? copyImage : undefined} />;
    return imageAvailable
      ? <ExpandingMenu source={source} writeImage={copyImage} tokens={tokens} trigger={hover ? "hover" : "longPress"} onTranslate={translate} />
      : <ToolbarCopyButton text={source} tokens={tokens} label="Copy Markdown table" align="start" outlined />;
  };
  return <SelectionCopyMenu selected={selected} source={source} tokens={tokens} frame={frame} control={control} toolbar={toolbar}
    writeImage={imageAvailable ? copyImage : undefined} />;
}

/** Memoised: a streamed chunk redraws the table, not its closed corner. */
export const TableCopyMenu = memo(TableCopyMenuBody);

function TableToolbar({ source, frame, tokens, translate, writeImage }: {
  source(): string;
  frame: RefObject<View | null>;
  tokens: ExtendedThemeTokens;
  translate?: () => void;
  writeImage?: TableImageWriter;
}) {
  const { language } = useEnhancerPreferences();
  const { copy, copyWith } = useCopy();
  const composer = useContext(ChatComposerContext);
  const toast = useToast();
  const quote = () => {
    const value = source();
    const added = Platform.OS === "web"
      ? insertIntoComposer(value, frame.current as unknown as Element | null, "line")
      : composer?.appendText(composerQuoteText(value));
    if (added) toast.show(toolbarLabel("Quoted in the message box", language));
    else void copy(value, { label: COPY_MARKDOWN_LABEL });
  };
  return <TimelineCardToolbar title={toolbarLabel("Table", language)} tokens={tokens} height={CODE_HEADER_HEIGHT}>
    {Platform.OS === "web" || composer ? <ToolbarButton timelineAction icon="TextQuote" label={QUOTE_LABEL} tokens={tokens} onPress={quote} /> : null}
    {writeImage ? <ToolbarButton timelineAction icon="Image" label={COPY_IMAGE_LABEL} tokens={tokens} onPress={() => { void copyWith(writeImage, { label: COPY_IMAGE_LABEL }); }} /> : null}
    {translate ? <ToolbarItem timelineAction label={TRANSLATE_TABLE_LABEL} tokens={tokens} onPress={translate}>
      {({ hovered }) => <Icon icon={TRANSLATE_ICON} size={14} color={hovered ? tokens.foreground : tokens.foregroundMuted} />}
    </ToolbarItem> : null}
    <ToolbarCopyButton timelineAction text={source} label={COPY_MARKDOWN_LABEL} tokens={tokens} />
  </TimelineCardToolbar>;
}

/**
 * The table's corner. Until a cell is selected it holds the closed control on
 * a backing of the card's colour, so the table's border does not show through
 * it, and nothing else: a reply can hold dozens of tables and most are never
 * selected. The menu mounts with the first selection and stays through its
 * exit, which a new selection can interrupt.
 */
function SelectionCopyMenu({ control, selected, source, tokens, frame, writeImage, toolbar }: {
  /** The closed control, handed the whole table's Translate where a reply offers it. */
  control(translate?: () => void): ReactNode;
  selected?: TableSelected;
  source: () => string;
  tokens: ExtendedThemeTokens;
  frame: RefObject<View | null>;
  writeImage?: TableImageWriter;
  toolbar: boolean;
}) {
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  const [held, setHeld] = useState(false);
  const [translation, setTranslation] = useState<{ agentId: string; kind: SelectionTranslationScopeValue["kind"]; text: string } | null>(null);
  const close = () => setTranslation(null);
  // The whole table, in the same panel as selected cells: its Markdown, read when pressed.
  const translateTable = scope && (settings.values.enabled || (!toolbar && settings.status !== "ready")) ? () => {
    const text = source();
    if (text) setTranslation({ agentId: scope.agentId, kind: scope.kind, text });
  } : undefined;
  const children = control(translateTable);
  if (selected !== undefined && !held) setHeld(true);
  return <>
    {held || selected ? <SelectionMenu selected={selected} tokens={tokens} onHidden={() => setHeld(false)} writeImage={writeImage}
      onTranslate={scope && selected ? () => {
        setTranslation({ agentId: scope.agentId, kind: scope.kind, text: selected.translationText() });
        selected.dismiss();
      } : undefined} /> : toolbar ? children : (
      <View testID="table-native-copy-slot" style={[styles.nativeSlot, styles.closedSlot, { backgroundColor: tokens.surface0 }]}>
        {children}
      </View>
    )}
    {scope && translation?.agentId === scope.agentId && translation.kind === scope.kind
      ? <TableSelectionTranslation key={translation.text} scope={scope} original={translation.text} frame={frame} tokens={tokens} close={close} />
      : null}
  </>;
}

function TableSelectionTranslation({ scope, original, frame, tokens, close }: {
  scope: SelectionTranslationScopeValue;
  original: string;
  frame: RefObject<View | null>;
  tokens: ExtendedThemeTokens;
  close(): void;
}) {
  const { view, start } = useSelectionTranslation(scope, original);
  useEffect(() => { start(); }, [start]);
  if (!view) return null;
  if (Platform.OS === "web") {
    return <WebMessageTranslation original={original} anchor={frame} view={view} tokens={tokens} retry={start} close={close} />;
  }
  return <TranslationSheet close={close}>
    <SelectionTranslationPanel original={original} view={view} tokens={tokens} onRetry={start} onClose={close} sheet />
  </TranslationSheet>;
}

/**
 * The open menu: the slot widens to it so native hit testing reaches every
 * entry, while the frame inside animates. The closed control under it is not
 * mounted meanwhile; the frame paints its own fill and covers the control's
 * place at every width, so no full-width backing remains during the exit.
 */
function SelectionMenu({ selected, tokens, onHidden, onTranslate, writeImage }: {
  selected?: TableSelected;
  tokens: ExtendedThemeTokens;
  /** The exit has finished: the closed control returns. */
  onHidden(): void;
  onTranslate?: () => void;
  writeImage?: TableImageWriter;
}) {
  const { copy, copyWith } = useCopy();
  const composer = useContext(ChatComposerContext);
  const { language } = useEnhancerPreferences();
  const settings = useTranslationSettingsState();
  const translate = onTranslate && !(settings.status === "ready" && !settings.values.enabled);
  const reducedMotion = useReducedMotion();
  const windowWidth = useWindowDimensions().width;
  const open = selected !== undefined;
  const anchorRef = useRef<View>(null);
  const dismiss = selected?.dismiss;
  const selectedText = selected?.text;
  const keeps = selected?.keeps;
  useEffect(() => {
    if (!dismiss || Platform.OS !== "web") return;
    // The selection rides the page and the corner pins over it: only a press elsewhere drops it.
    const release = bindTouchDismiss(anchorRef.current, dismiss, { keep: keeps, keepOnScroll: true });
    const doc = (anchorRef.current as unknown as HTMLElement | null)?.ownerDocument;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") dismiss();
      // Cell selection no longer uses a browser range; keep the copy shortcut.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "c"
        && !(event.target as Element | null)?.closest?.("input, textarea, [contenteditable=true]")) {
        event.preventDefault();
        if (selectedText) void copy(selectedText, { feedback: "toast", label: "Copy selected" });
      }
    };
    doc?.addEventListener("keydown", onKeyDown);
    return () => { release(); doc?.removeEventListener("keydown", onKeyDown); };
  }, [dismiss, selectedText, keeps, copy]);
  const [measured, setMeasured] = useState<number | null>(null);
  const width = useRef(new Animated.Value(FLOAT.control)).current;
  const reveal = useRef(new Animated.Value(0)).current;
  const latestOpen = useRef(open);
  latestOpen.current = open;
  useLayoutEffect(() => {
    const target = open && measured !== null ? measured : FLOAT.control;
    const visible = open && measured !== null ? 1 : 0;
    if (reducedMotion) {
      width.setValue(target);
      reveal.setValue(visible);
      if (!open) onHidden();
      return;
    }
    // Only the absolute clipping frame changes width; the row inside keeps
    // its measured size, and the table never participates in this layout.
    const frameAnimation = Animated.timing(width, {
      toValue: target, duration: open ? 180 : 160, easing: easing.out, useNativeDriver: false,
    });
    const labelAnimation = Animated.timing(reveal, {
      toValue: visible, duration: open ? 140 : 80, easing: easing.out, useNativeDriver: Platform.OS !== "web",
    });
    frameAnimation.start(({ finished }) => {
      if (finished && !latestOpen.current) onHidden();
    });
    labelAnimation.start();
    return () => { frameAnimation.stop(); labelAnimation.stop(); };
  }, [open, measured, reducedMotion, width, reveal]);
  const revealStyle = { opacity: reveal, transform: [{ translateX: reveal.interpolate({ inputRange: [0, 1], outputRange: [-4, 0] }) }] };
  return (
    // A tap on the menu is its own: the Markdown view would take it for a tap elsewhere and drop the cells.
    <View ref={anchorRef} testID="table-native-copy-slot" style={[styles.nativeSlot, { width: measured ?? FLOAT.control }]}
      onTouchEnd={Platform.OS === "web" ? undefined : (event) => event.stopPropagation()}>
      <Animated.View testID="table-selection-menu-animation" pointerEvents={open ? "auto" : "none"}
        accessibilityElementsHidden={!open}
        aria-hidden={!open}
        // On web it is lifted like the hover menu (`ExpandingMenu`, web only), its shadow coming
        // and going with it. Native floating controls here draw no shadow, and this frame clips.
        style={[styles.frame, styles.nativeFrame, Platform.OS === "web" && shadowMotion(open, reducedMotion),
          { width, backgroundColor: tokens.surface0, ...floatEdge(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark),
            Platform.OS === "web" ? floatShadow(tokens, open) : null) }]}>
        <View style={{ width: windowWidth }}>
          {/* As tall as the frame's inside, so the entries' fills sit 1 in from its top and bottom alike. */}
          <View testID="table-selection-menu-row" style={[styles.selectedRow, inner()]}
            onLayout={(event) => setMeasured(Math.ceil(event.nativeEvent.layout.width) + frameBorder() * 2)}>
            <CapsuleCells tokens={tokens}>
              <SelectedEntry first open={open} tokens={tokens} label={open ? "Copy selected cell" : undefined}
                icon={<Icon name="Copy" size={FLOAT.iconSize} color={tokens.foregroundMuted} />}
                onPress={() => {
                  if (selected) void copy(selected.text, { feedback: "toast", label: "Copy selected" })
                    .then((ok) => { if (ok) selected.dismiss(); });
                }}>
                <Animated.View style={revealStyle}>
                  <Text selectable={false} numberOfLines={1}
                    style={[styles.label, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
                    {toolbarLabel("Copy selected", language)}
                  </Text>
                </Animated.View>
              </SelectedEntry>
              {writeImage ? (
                <Animated.View style={revealStyle}>
                  <SelectedEntry open={open} tokens={tokens} label={open ? COPY_IMAGE_LABEL : undefined}
                    icon={<Icon name="Image" size={FLOAT.iconSize} color={tokens.foregroundMuted} />}
                    onPress={() => {
                      if (selected) void copyWith(() => writeImage(selected.imageRows()), { feedback: "toast", label: COPY_IMAGE_LABEL })
                        .then((ok) => { if (ok) selected.dismiss(); });
                    }}>
                    <Text selectable={false} numberOfLines={1}
                      style={[styles.label, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
                      {toolbarLabel(COPY_IMAGE_LABEL, language)}
                    </Text>
                  </SelectedEntry>
                </Animated.View>
              ) : null}
              {Platform.OS === "web" || composer ? (
                <Animated.View style={revealStyle}>
                  <SelectedEntry open={open} tokens={tokens} label={open ? "Add to chat" : undefined}
                    icon={<Icon name="MessageSquarePlus" size={FLOAT.iconSize} color={tokens.foregroundMuted} />}
                    onPress={() => {
                      if (!selected) return;
                      const added = Platform.OS === "web"
                        ? insertIntoComposer(selected.text, anchorRef.current as unknown as Element | null)
                        : composer!.appendText(composerQuoteText(selected.text));
                      if (added) selected.dismiss();
                    }}>
                    <Text selectable={false} numberOfLines={1}
                      style={[styles.label, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
                      {toolbarLabel("Add to chat", language)}
                    </Text>
                  </SelectedEntry>
                </Animated.View>
              ) : null}
              {translate ? (
                <Animated.View style={revealStyle}>
                  <SelectedEntry open={open} tokens={tokens} label="Translate selected cells" reachable onPress={onTranslate!}
                    icon={<Icon icon={TRANSLATE_ICON} size={FLOAT.iconSize} color={tokens.foregroundMuted} />}>
                    <Text selectable={false} numberOfLines={1}
                      style={[styles.label, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
                      {toolbarLabel("Translate", language)}
                    </Text>
                  </SelectedEntry>
                </Animated.View>
              ) : null}
            </CapsuleCells>
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

/**
 * One entry of the selection menu, as the hover menu's (`Entry`): inset from
 * the frame, with its own rounded fill under a pointer and while pressed.
 */
function SelectedEntry({ first = false, open, tokens, label, reachable = false, icon, onPress, children }: {
  /** Under the closed square: its icon stays where the closed control's was. */
  first?: boolean;
  open: boolean;
  tokens: ExtendedThemeTokens;
  label: string | undefined;
  /** Kept in reach while the menu closes (Translate), as it was before. */
  reachable?: boolean;
  icon: ReactNode;
  onPress(): void;
  children: ReactNode;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      {...(reachable ? null : { accessible: open, focusable: open })}
      onPress={onPress} onHoverIn={hoverProps.onHoverIn} onHoverOut={hoverProps.onHoverOut}
      style={({ pressed }) => [styles.selected, first ? styles.selectedFirst : styles.selectedLast, selectedHeight(),
        Platform.OS === "web" && FILL_MOTION,
        { backgroundColor: pressed ? floatPressed(tokens) : hovered && open ? floatHover(tokens) : "transparent" }]}>
      {icon}
      {children}
    </Pressable>
  );
}

/** The hover menu's fill transition (`menuMotion`). */
const FILL_MOTION = { transitionProperty: "background-color", transitionDuration: "100ms", transitionTimingFunction: FLOAT_EASE.out } as object;

/** A selection entry's height: the frame's inside, less the entries' inset above and below. */
function selectedHeight(): ViewStyle {
  return { height: FLOAT.control - frameBorder() * 2 - ENTRY_INSET * 2 };
}

function ExpandingMenu({ source, writeImage, tokens, trigger, onTranslate }: {
  source: () => string;
  writeImage(): Promise<void>;
  tokens: ExtendedThemeTokens;
  /** The whole table's translation; absent where the table is not in a reply or translation is off. */
  onTranslate?: () => void;
  /** A pointer opens it by resting on it; touch by a long press, and a scroll or a touch elsewhere closes it. */
  trigger: "hover" | "longPress";
}) {
  const anchorRef = useRef<View>(null);
  const rowRef = useRef<View>(null);
  // Bound to the whole control, so the pointer moving between entries keeps it open.
  const { hovered, hoverProps } = useHover(anchorRef);
  // Keyboard focus opens it too, so Tab reaches the second entry. A tap also
  // focuses a button on some phones, so touch leaves focus out.
  const [focused, setFocused] = useState(0);
  const [pressedOpen, setPressedOpen] = useState(false);
  const open = trigger === "hover" ? hovered || focused > 0 : pressedOpen;
  useLayoutEffect(() => {
    if (trigger === "longPress") suppressTouchCallout(anchorRef.current);
  }, [trigger]);
  useEffect(() => {
    if (!pressedOpen) return;
    return bindTouchDismiss(anchorRef.current, () => setPressedOpen(false));
  }, [pressedOpen]);
  const reducedMotion = useReducedMotion();
  // The open width, measured from the row of entries, which is laid out at
  // its full size whether or not the frame shows it.
  const [openWidth, setOpenWidth] = useState<number | null>(null);
  const markdown = useCopy();
  const image = useCopy();
  const copyMarkdown = useCallback(() => {
    const value = source();
    if (value) void markdown.copy(value, { label: COPY_MARKDOWN_LABEL });
  }, [markdown.copy, source]);
  const toast = useToast();
  // As a reply block's Quote: the table's Markdown at the caret, as it is, on a
  // line of its own (a table only renders from a line's start); with no message
  // box on screen it goes to the clipboard instead.
  const quote = useCallback(() => {
    const value = source();
    if (!value) return;
    if (insertIntoComposer(value, anchorRef.current as unknown as Element | null, "line")) {
      toast.show(toolbarLabel("Quoted in the message box", getEnhancerPreferences().language));
    } else void markdown.copy(value, { label: COPY_MARKDOWN_LABEL });
  }, [markdown.copy, source, toast]);
  const copyImage = useCallback(() => {
    void image.copyWith(writeImage, { label: COPY_IMAGE_LABEL });
  }, [image.copyWith, writeImage]);
  const motion = menuMotion(open, reducedMotion);
  const focus = {
    onFocus: () => setFocused((count) => count + 1),
    onBlur: () => setFocused((count) => Math.max(0, count - 1)),
  };
  return (
    <View
      ref={anchorRef}
      style={[
        styles.frame,
        motion.frame,
        {
          width: open ? openWidth ?? FLOAT.control : FLOAT.control,
          backgroundColor: tokens.surface0,
          ...floatEdge(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark), floatShadow(tokens, open)),
        },
      ]}
    >
      <View
        ref={rowRef}
        style={[styles.row, inner()]}
        onLayout={() => { if (rowRef.current) setOpenWidth(webLayoutWidth(rowRef.current)); }}
      >
        <CapsuleCells tokens={tokens}>
          <Entry
            icon="Copy"
            label={COPY_MARKDOWN_LABEL}
            copied={markdown.copied}
            open={open}
            first
            motion={motion}
            onPress={copyMarkdown}
            onLongPress={trigger === "longPress" ? () => setPressedOpen(true) : undefined}
            onHoverIn={hoverProps.onHoverIn}
            focus={focus}
            tokens={tokens}
          />
          <Entry
            icon="Image"
            label={COPY_IMAGE_LABEL}
            copied={image.copied}
            open={open}
            motion={motion}
            onPress={copyImage}
            onHoverIn={hoverProps.onHoverIn}
            focus={focus}
            tokens={tokens}
          />
          <Entry
            icon="TextQuote"
            label={QUOTE_LABEL}
            copied={false}
            open={open}
            motion={motion}
            onPress={quote}
            onHoverIn={hoverProps.onHoverIn}
            focus={focus}
            tokens={tokens}
          />
          {onTranslate ? (
            <Entry
              icon={TRANSLATE_ICON}
              label={TRANSLATE_TABLE_LABEL}
              name="Translate"
              copied={false}
              open={open}
              motion={motion}
              onPress={onTranslate}
              onHoverIn={hoverProps.onHoverIn}
              focus={focus}
              tokens={tokens}
            />
          ) : null}
        </CapsuleCells>
      </View>
    </View>
  );
}

/**
 * One entry. Both stay mounted so the frame can widen over them; while it is
 * closed the names and the second entry are faded out and shifted 4 to the
 * left, and the second entry, clipped away, is out of the tab order and
 * hidden from assistive tech.
 */
function Entry({ icon, label, name: shownName, copied, open, first = false, motion, onPress, onLongPress, onHoverIn, focus, tokens }: {
  /** A Lucide name, or a plugin icon (translation's mark). */
  icon: string | PluginIcon;
  label: string;
  /** The name drawn, when it is shorter than the accessible label ("Translate" for "Translate table"). */
  name?: string;
  copied: boolean;
  open: boolean;
  /** The entry under the closed square: the only one reachable while closed. */
  first?: boolean;
  motion: MenuMotion;
  onPress(): void;
  onLongPress?: () => void;
  onHoverIn(): void;
  focus: { onFocus(): void; onBlur(): void };
  tokens: ExtendedThemeTokens;
}) {
  const { hovered, hoverProps } = useHover();
  const preferences = useEnhancerPreferences();
  const reachable = open || first;
  const name = (
    <Text
      selectable={false}
      numberOfLines={1}
      style={[styles.label, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}
    >
      {toolbarLabel(shownName ?? label, preferences.language)}
    </Text>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Copied" : label}
      aria-hidden={!reachable}
      focusable={reachable}
      onPress={onPress}
      onLongPress={onLongPress}
      onHoverIn={() => {
        hoverProps.onHoverIn();
        onHoverIn();
      }}
      onHoverOut={hoverProps.onHoverOut}
      {...focus}
      style={({ pressed }) => [
        styles.entry,
        first ? styles.entryFirst : [styles.entryLast, motion.reveal, revealed(open)],
        motion.fill,
        {
          backgroundColor: !open ? "transparent"
            : pressed ? floatPressed(tokens)
            : hovered ? floatHover(tokens)
            : "transparent",
        },
      ]}
    >
      {/* The check is the result, so it alone takes a colour; the icons stay muted like the preview toolbar's. */}
      {copied || typeof icon === "string"
        ? <Icon name={copied ? "Check" : icon as string} size={FLOAT.iconSize} color={copied ? tokens.success : tokens.foregroundMuted} />
        : <Icon icon={icon} size={FLOAT.iconSize} color={tokens.foregroundMuted} />}
      {first ? <View style={[motion.reveal, revealed(open)]}>{name}</View> : name}
    </Pressable>
  );
}

interface MenuMotion {
  frame: object;
  /** The names and the second entry. */
  reveal: object;
  /** An entry's hover and press fill. */
  fill: object;
}

/**
 * CSS transitions, as the menu exists on web only (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/table-copy-menu.md).
 * Opening widens the frame and lifts its shadow over 180 ms, and the names
 * follow 40 ms later; closing fades the names first and narrows the frame
 * over 160 ms. The declarations follow the state being entered, so a pointer
 * that leaves halfway reverses from where the frame is.
 */
function menuMotion(open: boolean, reducedMotion: boolean): MenuMotion {
  const ms = (value: number) => `${motionDuration(value, reducedMotion)}ms`;
  return {
    frame: {
      transitionProperty: "width, box-shadow",
      transitionDuration: open ? `${ms(180)}, ${ms(180)}` : `${ms(160)}, ${ms(120)}`,
      transitionTimingFunction: FLOAT_EASE.out,
    },
    reveal: {
      transitionProperty: "opacity, transform",
      transitionDuration: open ? ms(140) : ms(80),
      transitionDelay: open ? ms(40) : "0ms",
      transitionTimingFunction: open ? FLOAT_EASE.out : FLOAT_EASE.in,
    },
    fill: {
      transitionProperty: "background-color",
      transitionDuration: ms(100),
      transitionTimingFunction: FLOAT_EASE.out,
    },
  };
}

/** The selection menu's shadow, on the hover menu's timing (`menuMotion`). */
function shadowMotion(open: boolean, reducedMotion: boolean): object {
  return {
    transitionProperty: "box-shadow",
    transitionDuration: `${motionDuration(open ? 180 : 120, reducedMotion)}ms`,
    transitionTimingFunction: FLOAT_EASE.out,
  };
}

function revealed(open: boolean): object {
  return open ? { opacity: 1, transform: [{ translateX: 0 }] } : { opacity: 0, transform: [{ translateX: -4 }] };
}

/**
 * The frame's border: a native hairline. Web draws its half-point edge in the
 * shadow instead (`ui/edge.ts`; a border under 1 CSS px draws a whole pixel),
 * so there the frame has none to take from its size.
 */
function frameBorder(): number {
  return Platform.OS === "web" ? 0 : StyleSheet.hairlineWidth;
}

/** What the frame's border leaves of its height inside: the row and the selected-cell entry. */
function inner(): ViewStyle {
  return { height: FLOAT.control - frameBorder() * 2 };
}

const styles = StyleSheet.create({
  // At the table's corner, over its scroller.
  nativeSlot: { position: "absolute", top: 0, left: 0, width: FLOAT.control, height: FLOAT.control },
  // The closed backing takes the outlined button's corners (`ui/toolbar-button.tsx`),
  // the same as the open frame's, so expanding keeps one corner throughout.
  closedSlot: { borderRadius: FLOAT.capsuleRadius },
  nativeFrame: { position: "absolute", top: 0, left: 0 },
  // Laid out as the hover menu's row: inset from the frame, the entries apart by the float inset.
  selectedRow: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", paddingHorizontal: ENTRY_INSET, gap: FLOAT.inset },
  // Centred in the row, as tall as the frame's inside: `alignSelf` here is vertical.
  selected: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: FLOAT.iconText,
    borderRadius: FLOAT.cellRadius },
  selectedFirst: { paddingLeft: (FLOAT.control - FLOAT.iconSize) / 2 - ENTRY_INSET, paddingRight: 10 },
  selectedLast: { paddingLeft: 8, paddingRight: 10 },
  // A rounded square while closed; open, the same frame is a wider rounded rectangle.
  frame: {
    height: FLOAT.control,
    borderRadius: FLOAT.capsuleRadius,
    overflow: "hidden",
  },
  // Out of the frame's flow, so it keeps its full width while the frame clips it.
  // Match the vertical inset from centering the entries in the frame.
  row: {
    position: "absolute",
    top: 0,
    left: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: ENTRY_INSET,
    gap: FLOAT.inset,
  },
  entry: {
    height: FLOAT.control - ENTRY_INSET * 2,
    borderRadius: FLOAT.cellRadius,
    flexDirection: "row",
    alignItems: "center",
    gap: FLOAT.iconText,
  },
  // The row inset and padding put the icon at the centre of the closed square.
  entryFirst: { paddingLeft: (FLOAT.control - FLOAT.iconSize) / 2 - ENTRY_INSET, paddingRight: 10 },
  entryLast: { paddingLeft: 8, paddingRight: 10 },
  label: { fontSize: UI_SCALE.base, lineHeight: 16, fontWeight: "500", whiteSpace: "nowrap" } as object,
});
