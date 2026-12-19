import { useState, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { TimelineToolbarContext, ToolbarGroup, TooltipAlignContext, ToolbarFoldButton } from "../ui/toolbar-button";
import { AlwaysWrapPreview, HoverPreviewBody } from "../ui/hover-preview";

/**
 * A laid-out body with a toolbar button that swaps it for the call as it came
 * (its arguments and the tool's own text) and back, as a step list does.
 */
export function RawToggleView({ body, rawBody, tokens, renderHeader, running = false }: {
  body: ReactNode;
  rawBody: ReactNode;
  tokens: ExtendedThemeTokens;
  /** In a preview the toggle sits in the panel's toolbar. */
  renderHeader?(toggle: ReactNode): ReactNode;
  running?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const toggle = <ToolbarFoldButton icon={raw ? "LayoutList" : "Code"} label={raw ? "Show formatted view" : "Show raw text"}
    checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />;
  const shown = raw ? rawBody : body;
  return <AlwaysWrapPreview>
    {renderHeader ? renderHeader(toggle) : <TooltipAlignContext.Provider value="end"><TimelineToolbarContext.Provider value><ToolbarGroup style={styles.controls}>{toggle}</ToolbarGroup></TimelineToolbarContext.Provider></TooltipAlignContext.Provider>}
    {renderHeader ? <HoverPreviewBody key={raw ? "raw" : "formatted"} streaming={running}>{shown}</HoverPreviewBody> : shown}
  </AlwaysWrapPreview>;
}

const styles = StyleSheet.create({
  // Raised over the body below, so a button's name can hang down across it.
  controls: { justifyContent: "flex-end", zIndex: 1 },
});
