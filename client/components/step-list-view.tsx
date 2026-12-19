import { useState, type ReactNode } from "react";
import { View, StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { space } from "./theme-tokens";
import type { TaskListData } from "../../shared/contracts";
import { TaskList } from "./task-list";
import { TimelineToolbarContext, ToolbarGroup, TooltipAlignContext, ToolbarFoldButton } from "../ui/toolbar-button";
import { AlwaysWrapPreview, HoverPreviewBody } from "../ui/hover-preview";

/**
 * A step list (Antigravity's `update_steps`) drawn as the todo checklist,
 * with a toolbar button that swaps it for the call's raw JSON and back, as a
 * question card does.
 */
export function StepListView({ steps, tokens, compact = false, rawBody, renderHeader, running = false, translationAgentId, bare = false }: {
  steps: TaskListData;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  /** The call as the generic body draws it: its input JSON and output. */
  rawBody: ReactNode;
  /** In a preview the toggle sits in the panel's toolbar. */
  renderHeader?(toggle: ReactNode): ReactNode;
  running?: boolean;
  translationAgentId?: string;
  /** The switch lives in the opened card's header; draw the list alone. */
  bare?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const toggle = <ToolbarFoldButton icon={raw ? "ListChecks" : "FileJson"} label={raw ? "Show steps" : "Show raw data"}
    checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />;
  const list = <View testID="step-list">
    <TaskList data={steps} tokens={tokens} compact={compact} full translationAgentId={translationAgentId} />
  </View>;
  if (bare) return list;
  const body = raw ? rawBody : list;
  return <AlwaysWrapPreview>
    {renderHeader ? renderHeader(toggle) : <TooltipAlignContext.Provider value="end"><TimelineToolbarContext.Provider value><ToolbarGroup style={styles.controls}>{toggle}</ToolbarGroup></TimelineToolbarContext.Provider></TooltipAlignContext.Provider>}
    {renderHeader ? <HoverPreviewBody streaming={running}>{body}</HoverPreviewBody> : body}
  </AlwaysWrapPreview>;
}

const styles = StyleSheet.create({
  // Raised over the list below, so a button's name can hang down across it.
  controls: { justifyContent: "flex-end", zIndex: 1 },
});
