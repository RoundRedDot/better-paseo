import React from "react";
import { Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { unselectable } from "../../selection";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { SpinnerRing } from "../../../tasks/cards/status-icon";
import { useEnhancerPreferences } from "../../../preferences";
import { TURN_PHASE_LABELS, type TurnPhase } from "../turn-phase";
import type { RenderContext } from "./context";

/** Space between the chip and the reply text under it. */
const CHIP_GAP = 6;

const ICONS = {
  pending: "CircleHelp",
  done: "CircleCheck",
  failed: "CircleAlert",
} as const satisfies Record<Exclude<TurnPhase, "progress">, string>;

function phaseColors(phase: TurnPhase, tokens: RenderContext["tokens"]) {
  switch (phase) {
    case "done": return { color: tokens.success, background: tokens.successBg, border: tokens.successBorder };
    case "pending": return { color: tokens.warning, background: tokens.warningBg, border: tokens.warningBorder };
    case "failed": return { color: tokens.danger, background: tokens.dangerBg, border: tokens.dangerBorder };
    case "progress": return { color: tokens.foregroundMuted, background: tokens.surface1, border: tokens.borderSubtle };
  }
}

/**
 * A reply's turn phase tag as a status chip. Its row is one body line tall, so
 * the reply's first line (and the translate button centred on it) stays where
 * a paragraph's would be.
 */
export function TurnPhaseChip({ phase, context, tight }: {
  phase: TurnPhase;
  context: RenderContext;
  /** Body follows in the same block: pull it up from the root's block gap. */
  tight: boolean;
}) {
  const { tokens, metrics } = context;
  // The chip follows the settings page's language, not the tag's own word.
  const { language } = useEnhancerPreferences();
  const label = toolbarLabel(TURN_PHASE_LABELS[phase], language);
  const colors = phaseColors(phase, tokens);
  const fontSize = Math.max(12, metrics.bodySize - 2);
  const height = Math.min(metrics.bodyLineHeight, fontSize + 10);
  return (
    <View testID="turn-phase-chip" accessibilityRole="text" accessibilityLabel={label}
      style={{
        height: metrics.bodyLineHeight, flexDirection: "row", alignItems: "center",
        marginBottom: tight ? Math.min(0, CHIP_GAP - metrics.blockGap) : 0,
      }}>
      <View style={{
        height, flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 6, paddingRight: 8,
        borderRadius: height / 2, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background,
      }}>
        {phase === "progress"
          ? <SpinnerRing size={fontSize} color={colors.color} />
          : <Icon name={ICONS[phase]} size={fontSize} color={colors.color} />}
        <Text selectable={false} numberOfLines={1} style={[unselectable, {
          fontFamily: tokens.fontUi, fontSize, lineHeight: fontSize + 4, fontWeight: "600", color: colors.color,
        }]}>{label}</Text>
      </View>
    </View>
  );
}
