import {
  Children,
  createContext,
  createElement,
  Fragment,
  isValidElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from "react";
import { Platform, StyleSheet, Text, UIManager, type TextProps, type TextStyle } from "react-native";
import { contentTextProps, contentTextStyle } from "./content-text";
import { createErrorBoundary } from "./error-boundary";
import { selectionColorProps } from "../components/text-selection";
/**
 * Prose that iOS can select a range of on older hosts that still ship
 * `react-native-uitextview` (`RNUITextView` / `RNUITextViewChild`).
 *
 * Paseo 0.12+ removed `react-native-uitextview` in favor of
 * `react-native-enriched-markdown`, so on current hosts `hasViewManagerConfig`
 * is false and `ProseText` renders plain `<Text selectable>`. If an older or
 * custom host exposes the native view manager but has not registered its JS
 * view config (e.g. Bridgeless + Metro inlineRequires), `NativeTextBoundary`
 * catches the missing-view-config invariant and degrades permanently to plain
 * `<Text selectable>` instead of crashing the surface.
 *
 * Web and Android always keep `<Text selectable>`, which already selects ranges.
 */

let ROOT: ElementType = "RNUITextView" as unknown as ElementType;
const CHILD = "RNUITextViewChild" as unknown as ElementType;

let nativeChecked: boolean | undefined;
let nativeUnavailable = false;

/** Test-only reset for `ProseText` native availability and root element type. */
export function resetProseTextForTests(rootElement?: ElementType) {
  nativeChecked = undefined;
  nativeUnavailable = false;
  ROOT = rootElement ?? ("RNUITextView" as unknown as ElementType);
}
/**
 * Whether the host has the UITextView pair and has not failed view-config
 * lookup. Keeps newer/stripped hosts and lazy-loaded Bridgeless hosts on plain
 * `Text` instead of throwing an invariant violation.
 */
function nativeProse(): boolean {
  if (Platform.OS !== "ios" || nativeUnavailable) return false;
  if (nativeChecked === undefined) {
    try {
      nativeChecked = UIManager.hasViewManagerConfig("RNUITextView");
    } catch {
      nativeChecked = false;
    }
  }
  return nativeChecked;
}

function isMissingViewConfig(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("View config getter callback") || message.includes("View config not found");
}

const NativeTextBoundary = createErrorBoundary({
  shouldCatch: isMissingViewConfig,
  onCatch: () => { nativeUnavailable = true; },
});

interface Run {
  style: TextStyle;
  onPress?: TextProps["onPress"];
  onLongPress?: TextProps["onLongPress"];
}

/** The run a nested span inherits from; `null` outside a native root. */
const RunContext = createContext<Run | null>(null);

/** Text attributes a child fragment carries; the rest of a style is layout. */
const FRAGMENT_KEYS = [
  "color",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "fontFamily",
  "letterSpacing",
  "lineHeight",
  "textDecorationLine",
  "textDecorationStyle",
  "textDecorationColor",
  "textAlign",
  "backgroundColor",
] as const;

type NativeFontWeight = "normal" | "bold" | "ultraLight" | "light" | "medium" | "semibold" | "heavy";

/**
 * The child component's codegen spec takes named weights only, one per
 * UIKit weight it draws: thin and ultra-light both draw ultra-light, black
 * draws heavy.
 */
export function nativeFontWeight(weight: TextStyle["fontWeight"]): NativeFontWeight {
  switch (String(weight ?? "normal")) {
    case "100":
    case "200":
    case "ultralight":
      return "ultraLight";
    case "300":
    case "light":
      return "light";
    case "500":
    case "medium":
      return "medium";
    case "600":
    case "semibold":
      return "semibold";
    case "700":
    case "bold":
      return "bold";
    case "800":
    case "900":
    case "heavy":
    case "black":
      return "heavy";
    default:
      return "normal";
  }
}

/** A run's style merged over its parent's, reduced to fragment attributes. */
export function fragmentStyle(parent: TextStyle | null, own: TextProps["style"]): TextStyle {
  const merged = { ...(parent ?? {}), ...(StyleSheet.flatten(own) ?? {}) } as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of FRAGMENT_KEYS) {
    if (merged[key] !== undefined) out[key] = merged[key];
  }
  out.fontWeight = nativeFontWeight(merged.fontWeight as TextStyle["fontWeight"]);
  // react-native-uitextview passes the same default for a run with no fill.
  out.backgroundColor = merged.backgroundColor ?? "transparent";
  // The child maps its view shadow onto the text, and React Native's default
  // view shadow offset is (0, -3): left alone, every run draws a copy of
  // itself three points higher.
  out.shadowColor = "transparent";
  out.shadowOffset = { width: 0, height: 0 };
  return out as TextStyle;
}

/** Strings become fragments; elements (nested spans) render in place. */
function fragments(children: ReactNode, run: Run): ReactNode[] {
  return Children.toArray(children).map((child, index) => {
    if (typeof child === "string" || typeof child === "number") {
      return createElement(CHILD, {
        key: index,
        text: String(child),
        style: run.style,
        onPress: run.onPress,
        onLongPress: run.onLongPress,
      });
    }
    return isValidElement(child) ? child : null;
  });
}

/**
 * A block of selectable prose: a paragraph, a heading, a list item's body.
 * Inline runs inside it must be `ProseSpan`s: on iOS a plain `Text` nested in
 * the native root is not part of its text and does not draw.
 */
export function ProseText({ style, children, ...rest }: TextProps) {
  const native = nativeProse();
  const run = useMemo<Run>(() => ({ style: fragmentStyle(null, style) }), [style]);
  // UITextView starts on the system background, black in dark mode, and the
  // root only repaints when its fill prop changes: give it one, as
  // react-native-uitextview's own `flattenStyles` does.
  const rootStyle = useMemo(
    () => ({ ...(StyleSheet.flatten(style) ?? {}), backgroundColor: run.style.backgroundColor }),
    [style, run],
  );
  const redraw = useContext(ProseRedrawContext);
  if (!native) {
    return (
      <Text selectable style={[style, contentTextStyle()]} {...selectionColorProps()} {...rest} {...contentTextProps()}>
        {children}
      </Text>
    );
  }
  const root = (
    <ROOT
      selectable
      allowFontScaling={rest.allowFontScaling ?? true}
      numberOfLines={rest.numberOfLines}
      accessible={rest.accessible}
      accessibilityLabel={rest.accessibilityLabel}
      // The root reports each laid-out line's text (no geometry).
      onTextLayout={rest.onTextLayout}
      style={rootStyle}
    >
      {fragments(children, run)}
    </ROOT>
  );
  return (
    <NativeTextBoundary
      fallback={() => (
        <Text selectable style={[style, contentTextStyle()]} {...selectionColorProps()} {...rest} {...contentTextProps()}>
          {children}
        </Text>
      )}
    >
      <RunContext.Provider value={run}>
        {redraw ? <RedrawAtRest redraw={redraw} signature={textSignature(style, children)}>{root}</RedrawAtRest> : root}
      </RunContext.Provider>
    </NativeTextBoundary>
  );
}

/**
 * The details drawer's slide-in, as the native text in its body sees it. A
 * UITextView takes its string only as it draws (`RNUITextView` `drawRect:`),
 * and one whose text came or changed while the drawer was below the screen
 * stayed blank where it came to rest. That text mounts again at rest. Text
 * drawn before the slide is left alone: mounting every text again made the
 * whole body flash as the drawer settled.
 */
export interface ProseRedraw {
  /** Whether the drawer is sliding in. */
  sliding(): boolean;
  /** Calls `listener` each time the drawer comes to rest after sliding in; returns its removal. */
  onRedraw(listener: () => void): () => void;
}

export const ProseRedrawContext = createContext<ProseRedraw | null>(null);

/** What a native root draws: its runs' text and styles, nested spans included. */
export function textSignature(style: TextProps["style"], children: ReactNode): string {
  let out = JSON.stringify(StyleSheet.flatten(style) ?? null);
  Children.forEach(children, (child) => {
    if (typeof child === "string" || typeof child === "number") out += `|${child}`;
    else if (isValidElement(child)) {
      const props = child.props as { style?: TextProps["style"]; children?: ReactNode };
      out += `<${textSignature(props.style, props.children)}>`;
    }
  });
  return out;
}

/** Mounts its text again when the drawer rests, if that text came or changed during the slide. */
function RedrawAtRest({ redraw, signature, children }: { redraw: ProseRedraw; signature: string; children: ReactNode }) {
  const [drawn, setDrawn] = useState(0);
  const shown = useRef<string | null>(null);
  const stale = useRef(false);
  useLayoutEffect(() => {
    if (shown.current === signature) return;
    shown.current = signature;
    if (redraw.sliding()) stale.current = true;
  }, [redraw, signature]);
  useEffect(() => redraw.onRedraw(() => {
    if (!stale.current) return;
    stale.current = false;
    setDrawn((count) => count + 1);
  }), [redraw]);
  return <Fragment key={drawn}>{children}</Fragment>;
}

/**
 * Whether `SelectableText` below goes through `ProseText`. The phone preview
 * sets it, so a long press in a command or its output places a cursor and
 * handles on iOS instead of offering one Copy for the whole run. Elsewhere
 * those bodies stay plain `<Text selectable>`, as they were.
 */
export const ProseSelectionContext = createContext(false);

/** Selectable text: `ProseText` under `ProseSelectionContext`, else `<Text selectable>`. */
export function SelectableText(props: TextProps) {
  return useContext(ProseSelectionContext) ? <ProseText {...props} /> : <Text selectable {...selectionColorProps()} {...props} />;
}

/**
 * A run inside `SelectableText`: part of the native root's text when there is
 * one, else the nested `Text` it replaces, with exactly the props it is given.
 */
export function SelectableSpan(props: TextProps) {
  return useContext(RunContext) === null ? <Text {...props} /> : <ProseSpan {...props} />;
}

/**
 * An inline run inside `ProseText`: bold, a code span, a link. Outside a native
 * root (web, Android, a table cell drawn with plain `Text`) it is the nested
 * `Text` it replaces, with the props it is given. A run inherits its parent's
 * press handler, so the bold words of a link still open it.
 */
export function ProseSpan({ style, onPress, onLongPress, children, ...rest }: TextProps) {
  const parent = useContext(RunContext);
  const run = useMemo<Run | null>(
    () =>
      parent === null
        ? null
        : {
            style: fragmentStyle(parent.style, style),
            onPress: onPress ?? parent.onPress,
            onLongPress: onLongPress ?? parent.onLongPress,
          },
    [parent, style, onPress, onLongPress],
  );
  if (run === null) {
    return (
      <Text style={[style, contentTextStyle()]} onPress={onPress} onLongPress={onLongPress} {...rest} {...contentTextProps()}>
        {children}
      </Text>
    );
  }
  return <RunContext.Provider value={run}>{fragments(children, run)}</RunContext.Provider>;
}
