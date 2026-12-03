import React, { type ReactNode } from "react";
import { View } from "react-native";
import { InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, MarkdownCardTranslation } from "../../../translation/inline";
import { useEnhancerPreferences } from "../../../preferences";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { TimelineCardToolbar, timelineCardSurface } from "../../../ui/timeline-card";
import { ToolbarCopyButton } from "../../../ui/toolbar-button";
import { CODE_HEADER_HEIGHT } from "../../syntax-highlight";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { space } from "../../theme-tokens";

export function MarkdownProseCard({ title, source, copyLabel, tokens, streaming, children }: {
  title: string;
  source: string;
  copyLabel: string;
  tokens: ExtendedThemeTokens;
  streaming: boolean;
  children(translation?: string): ReactNode;
}) {
  const { language } = useEnhancerPreferences();
  return <MarkdownCardTranslation text={source} streaming={streaming}>
    {(inline) => <View style={timelineCardSurface(tokens)}>
      <TimelineCardToolbar title={toolbarLabel(title, language)} tokens={tokens} height={CODE_HEADER_HEIGHT}>
        {!streaming && inline && source ? <InlineTranslateButtonWithTokens timeline state={inline} tokens={tokens} testID="markdown-prose-card-translate" /> : null}
        <ToolbarCopyButton timelineAction label={copyLabel} tokens={tokens} text={source} />
      </TimelineCardToolbar>
      <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
        {inline ? <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} /> : null}
        {children(inline?.active && inline.view?.status === "done" ? inline.view.result.translation : undefined)}
      </View>
    </View>}
  </MarkdownCardTranslation>;
}
