import React, { memo, useMemo } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { dropGoogleFavicon, faviconLoaded, faviconSource, settleFavicon, useFaviconSites, type FaviconLookup } from "./favicon-cache";

/**
 * A site's favicon set in a line of prose, before a link's label (web and
 * Android, where a `Text` lays out a view inline). The globe stands in while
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
  const fallback = uri !== null && uri.startsWith("data:");
  // A data URI draws at once; the site's own waits for its first load.
  const loaded = fallback || faviconLoaded(host);
  const frame = { width: size, height: size };
  // The gap to the label is part of the view's own width: Android lays an
  // inline view out by its size alone and drops its margins.
  return (
    <View testID="inline-favicon" accessible={false} pointerEvents="none"
      style={[{ width: size + INLINE_FAVICON_GAP, height: size }, Platform.OS === "web"
        ? styles.inlineWeb
        // Android sets an inline view's bottom on the baseline; drop it to
        // the middle of the line as the web rule does.
        : { transform: [{ translateY: Math.round(size * 0.2) }] }]}>
      {loaded && uri !== null ? null : (
        <View testID="inline-favicon-globe" style={[styles.globe, frame]}>
          <Icon name="Globe" size={size} color={tokens.foregroundMuted} />
        </View>
      )}
      {uri === null ? null : (
        <Image key={uri} testID="inline-favicon-image" accessible={false} source={{ uri }}
          onError={() => (fallback ? dropGoogleFavicon(host, uri) : settleFavicon(host, false))}
          onLoad={fallback ? undefined : () => settleFavicon(host, true)} resizeMode="contain"
          style={[frame, { borderRadius: Math.round(size * 0.2), opacity: loaded ? 1 : 0 }]} />
      )}
    </View>
  );
});

/** Between the favicon and the link's label. */
export const INLINE_FAVICON_GAP = 5;

const styles = StyleSheet.create({
  inlineWeb: { verticalAlign: "middle", position: "relative", top: -1 } as object,
  globe: { position: "absolute", left: 0, top: 0, alignItems: "center", justifyContent: "center" },
});
