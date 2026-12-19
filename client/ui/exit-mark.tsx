import React from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { unselectable } from "../components/selection";
import { selectionColorProps } from "../components/text-selection";

/** The code of an `exit N` meta entry, or undefined for any other entry. */
export function parseExitMeta(entry: string): number | undefined {
  const match = /^exit (-?\d+)$/.exec(entry);
  return match ? Number(match[1]) : undefined;
}

/**
 * An exit code as a row draws it: a `Check` icon for success, or an `X` icon
 * plus the exit code for a failure. The words (`exit 0`) stay in summaries,
 * accessibility labels and copies.
 */
export function ExitMark({
  code,
  color,
  iconSize,
  textStyle,
  selectable = false,
}: {
  code: number;
  color: string;
  iconSize: number;
  textStyle?: StyleProp<TextStyle>;
  selectable?: boolean;
}) {
  if (code === 0) {
    return <Icon name="Check" size={iconSize} color={color} />;
  }
  return (
    <View style={styles.row}>
      <Icon name="X" size={iconSize} color={color} />
      <Text
        selectable={selectable}
        {...selectionColorProps()}
        numberOfLines={1}
        style={[styles.code, !selectable && unselectable, { color }, textStyle]}
      >
        {String(code)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  code: {
    includeFontPadding: false,
    textAlignVertical: "center",
    fontVariant: ["tabular-nums"],
  },
});
