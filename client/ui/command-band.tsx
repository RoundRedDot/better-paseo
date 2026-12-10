import React, { useContext, useMemo, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { radiusV2, space } from "../components/theme-tokens";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { selectionCodeText } from "../components/selection-actions";
import { ensureLinkHoverStyle } from "../components/markdown/render/link-hover";
import { SelectableText } from "./prose-text";
import { useZoomedTokens } from "./text-zoom";
import { PathContext } from "./path-text";
import { useHomeDirectory } from "../state/home-directory";
import { shortenHome } from "../paths/format-path";
import { useHover } from "./use-hover";

const webPathUnderline = { dataSet: { bcpathhover: "" } };

/**
 * The band a shell or git call's command sits on: one line on its own fill,
 * ruled at the left, apart from what follows it.
 */
export function CommandBand({ tokens, style, children }: {
  tokens: ExtendedThemeTokens;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const band = useMemo(
    () => ({
      backgroundColor: tokens.v2.surface2,
      borderLeftWidth: 2,
      borderLeftColor: tokens.row.meta,
      borderTopRightRadius: radiusV2.block,
      borderBottomRightRadius: radiusV2.block,
      paddingVertical: space.xs,
      paddingHorizontal: space.sm,
    }),
    [tokens],
  );
  return <View style={[band, style]}>{children}</View>;
}

/** The whole path at the top of a preview, on the command's band. */
export function PreviewPath({ path, tokens: given, onOpen }: { path: string; tokens: ExtendedThemeTokens; onOpen?: () => void }) {
  const tokens = useZoomedTokens(given);
  const { home: contextHome, foreign } = useContext(PathContext);
  const fallbackHome = useHomeDirectory(contextHome === undefined && !foreign);
  const home = contextHome ?? fallbackHome;
  const { hovered, hoverProps } = useHover();
  const showUnderline = Boolean(onOpen) && hovered;
  const webUnderline = showUnderline && Platform.OS === "web";
  if (webUnderline) ensureLinkHoverStyle(tokens.link);
  const PathLabel = onOpen ? Text : SelectableText;
  const band = (
    <CommandBand tokens={tokens}>
      <PathLabel
        {...selectionCodeText}
        {...(webUnderline ? webPathUnderline : undefined)}
        style={[
          styles.clear,
          {
            fontFamily: tokens.fontMono,
            fontSize: tokens.typography.mono.size,
            lineHeight: tokens.typography.mono.lineHeight,
            color: tokens.row.outputText,
          },
          onOpen && styles.link,
          showUnderline && !webUnderline && styles.nativeUnderline,
        ]}
      >
        {shortenHome(path, home)}
      </PathLabel>
    </CommandBand>
  );
  if (!onOpen) return band;
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={path} onPress={onOpen} {...hoverProps}>
      {band}
    </Pressable>
  );
}

// A UITextView paints its own white unless told otherwise.
const styles = StyleSheet.create({
  clear: { backgroundColor: "transparent" },
  link: { alignSelf: "flex-start" },
  nativeUnderline: { textDecorationLine: "underline", textDecorationStyle: "dashed" },
});
