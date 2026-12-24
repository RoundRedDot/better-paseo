import React, { memo, useMemo } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { FaviconPlate } from "./favicon-plate";
import { dropGoogleFavicon, faviconLoaded, faviconSource, settleFavicon, useFaviconSites, type FaviconLookup } from "./favicon-cache";

const LINK_PLACEHOLDER_ICON = {
  svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10 13a5 5 0 0 0 7.1.5l3-3a5 5 0 0 0-7.1-7.1l-1.7 1.7m2.7 5.9a5 5 0 0 0-7.1-.5l-3 3a5 5 0 0 0 7.1 7.1l1.7-1.7"/>
  </svg>`,
};

/**
 * A site's favicon set in a line of prose, before a link's label (web and
 * Android, where a `Text` lays out a view inline). The link icon stands in while
 * it loads and stays when there is none; what a host's favicon did once
 * (`favicon-cache.ts`) every later link draws at once, asking nothing again.
 *
 * Kept apart from `web-favicon.tsx`: that module draws tool rows and pulls in
 * the row header, which itself renders Markdown, so the prose renderer must
 * not import it.
 */
export const InlineFavicon = memo(function InlineFavicon({ site: host, size, tokens, lookup }: {
  /** The link's origin (`favicon-cache.ts`). */
  site: string; size: number; tokens: ExtendedThemeTokens;
  /** Google's service through the daemon, when the user allows it. */
  lookup: FaviconLookup | null;
}) {
  // Re-renders when this site's favicon settles, not when any other one does.
  useFaviconSites(useMemo(() => [host], [host]));
  const uri = faviconSource(host, lookup);
  // A data URI (shipped with the plugin, or Google's) draws at once; the
  // site's own waits for its first load.
  const inline = uri !== null && uri.startsWith("data:");
  const loaded = inline || faviconLoaded(host);
  const frame = { width: size, height: size };
  // The gap to the label is part of the view's own width: Android lays an
  // inline view out by its size alone and drops its margins.
  return (
    <View testID="inline-favicon" accessible={false} pointerEvents="none"
      style={[{ width: inlineFaviconWidth(size), height: size }, Platform.OS === "web"
        ? styles.inlineWeb
        // Android sets an inline view's bottom on the baseline; drop it to
        // the middle of the line as the web rule does.
        : { transform: [{ translateX: ANDROID_INSET }, { translateY: Math.round(size * 0.2) }] }]}>
      {loaded && uri !== null ? null : (
        <View testID="inline-favicon-placeholder" style={[styles.placeholder, frame]}>
          <Icon icon={LINK_PLACEHOLDER_ICON} size={size} color={tokens.link} />
        </View>
      )}
      {tokens.isDark && loaded && uri !== null ? <FaviconPlate size={size} /> : null}
      {uri === null ? null : (
        <Image key={uri} testID="inline-favicon-image" accessible={false} source={{ uri }}
          onError={() => (inline ? dropGoogleFavicon(host, uri) : settleFavicon(host, false))}
          onLoad={inline ? undefined : () => settleFavicon(host, true)} resizeMode="contain"
          style={[frame, { borderRadius: size / 2, opacity: loaded ? 1 : 0 }]} />
      )}
    </View>
  );
});

/** Between the favicon and the link's label. */
const INLINE_FAVICON_GAP = 5;
// Leave room before the Android attachment, including the dark plate's 1px overhang.
const ANDROID_INSET = 4;

export function inlineFaviconWidth(size: number): number {
  return size + INLINE_FAVICON_GAP + (Platform.OS === "android" ? ANDROID_INSET : 0);
}

const styles = StyleSheet.create({
  inlineWeb: { verticalAlign: "middle", position: "relative", top: -1 } as object,
  placeholder: { position: "absolute", left: 0, top: 0, alignItems: "center", justifyContent: "center" },
});
