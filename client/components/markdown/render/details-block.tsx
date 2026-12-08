import React from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { Token } from "../../../vendor/marked";
import { useEnhancerPreferences } from "../../../preferences";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { hashText, useDisclosure } from "../../../state/disclosure-store";
import type { DetailsToken } from "../details";
import type { RenderContext } from "./context";
import { renderInline } from "./inline";

const CHEVRON = 14;
const CHEVRON_GAP = 6;

/**
 * `<details>` as Codex draws it: the summary on a row behind a chevron, the
 * body below it only while expanded. Folded unless the tag carries `open`.
 * The reader's choice outlives a remount of the row (`disclosure-store`).
 */
export function DetailsBlock({ token, context, blockKey, renderTokens }: {
  token: DetailsToken;
  context: RenderContext;
  /** The block's key in the reply; with the summary it names the reader's choice. */
  blockKey: string;
  renderTokens(tokens: Token[]): React.ReactNode;
}) {
  const { tokens, styles, metrics } = context;
  const { language } = useEnhancerPreferences();
  const [expanded, setExpanded] = useDisclosure(`md-details:${blockKey}:${hashText(token.summary)}`, token.open);
  const fallback = resolveLanguage(language) === "zh" ? "详细信息" : "Details";
  const label = token.summary === "" ? fallback : token.summary;
  return (
    <View testID="markdown-details" style={{ minWidth: 0 }}>
      <Pressable
        testID="markdown-details-summary"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={{ flexDirection: "row", alignItems: "flex-start", gap: CHEVRON_GAP, alignSelf: "flex-start", maxWidth: "100%" }}
      >
        <View style={{ height: metrics.bodyLineHeight, justifyContent: "center" }}>
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={CHEVRON} color={tokens.foregroundMuted} />
        </View>
        <Text selectable={false} style={[styles.paragraph, { flexShrink: 1 }]}>
          {token.summaryTokens.length > 0 ? renderInline(token.summaryTokens, context, "ds") : label}
        </Text>
      </Pressable>
      {expanded && token.tokens.some((child) => child.type !== "space") ? (
        <View testID="markdown-details-body" style={{ paddingLeft: CHEVRON + CHEVRON_GAP, paddingTop: metrics.blockGap, gap: metrics.blockGap }}>
          {renderTokens(token.tokens)}
        </View>
      ) : null}
    </View>
  );
}
