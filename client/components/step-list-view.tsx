import { useState, type ReactNode } from "react";
import { View, StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { space } from "./theme-tokens";
import type { TaskListData } from "../../shared/contracts";
import { TaskList } from "./task-list";
import { TimelineToolbarContext, ToolbarButton, TooltipAlignContext } from "../ui/toolbar-button";
import { AlwaysWrapPreview, HoverPreviewBody } from "../ui/hover-preview";

/**
 * A step list (Antigravity's `update_steps`) drawn as the todo checklist,
 * with a toolbar button that swaps it for the call's raw JSON and back, as a
 * question card does.
 */
export function StepListView({ steps, tokens, compact = false, rawBody, renderHeader, running = false, translationAgentId }: {
  steps: TaskListData;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  /** The call as the generic body draws it: its input JSON and output. */
  rawBody: ReactNode;
  /** In a preview the controls sit in the panel's toolbar. */
  renderHeader?(controls: ReactNode): ReactNode;
  running?: boolean;
  translationAgentId?: string;
}) {
  const [raw, setRaw] = useState(false);
  const controls = <View style={styles.controls}>
    <ToolbarButton icon={raw ? "ListChecks" : "FileJson"} label={raw ? "Show steps" : "Show raw data"}
      checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />
  </View>;
  const body = raw ? rawBody : <View testID="step-list">
    <TaskList data={steps} tokens={tokens} compact={compact} full translationAgentId={translationAgentId} />
  </View>;
  return <AlwaysWrapPreview>
    {renderHeader ? renderHeader(controls) : <TooltipAlignContext.Provider value="start"><TimelineToolbarContext.Provider value>{controls}</TimelineToolbarContext.Provider></TooltipAlignContext.Provider>}
    {renderHeader ? <HoverPreviewBody streaming={running}>{body}</HoverPreviewBody> : body}
  </AlwaysWrapPreview>;
}

const styles = StyleSheet.create({
  // Raised over the list below, so a button's name can hang down across it.
  controls: { flexDirection: "row", alignItems: "center", gap: space.xs, zIndex: 1 },
});
