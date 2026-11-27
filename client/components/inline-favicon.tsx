import React, { memo, useCallback, useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { faviconUrl } from "../tools/web-link";
import { faviconFailed, faviconLoaded, settleFavicon } from "./favicon-cache";

/**
 * A site's favicon set in a line of prose, before a link's label (web and
 * Android, where a `Text` lays out a view inline). The globe stands in while
 * it loads and stays when the site has none; a host already known either way
 * (`favicon-cache.ts`) draws its final state at once and asks nothing.
 *
 * Kept apart from `web-favicon.tsx`: that module draws tool rows and pulls in
 * the row header, which itself renders Markdown, so the prose renderer must
 * not import it.
 */
export const InlineFavicon = memo(function InlineFavicon({ host, size, tokens }: {
  host: string; size: number; tokens: ExtendedThemeTokens;
}) {
  const [failed, setFailed] = useState(() => faviconFailed(host));
  const [loaded, setLoaded] = useState(() => faviconLoaded(host));
  const onError = useCallback(() => {
    settleFavicon(host, false);
    setFailed(true);
  }, [host]);
  const onLoad = useCallback(() => {
    settleFavicon(host, true);
    setLoaded(true);
  }, [host]);
  const frame = { width: size, height: size };
  return (
    <View testID="inline-favicon" accessible={false} pointerEvents="none"
      style={[styles.inline, frame, Platform.OS === "web"
        ? styles.inlineWeb
        // Android sets an inline view's bottom on the baseline; drop it to
        // the middle of the line as the web rule does.
        : { transform: [{ translateY: Math.round(size * 0.2) }] }]}>
      {loaded ? null : (
        <View testID="inline-favicon-globe" style={[styles.globe, frame]}>
          <Icon name="Globe" size={size} color={tokens.foregroundMuted} />
        </View>
      )}
      {failed ? null : (
        <Image testID="inline-favicon-image" accessible={false} source={{ uri: faviconUrl(host) }}
          onError={onError} onLoad={onLoad} resizeMode="contain"
          style={[frame, { borderRadius: Math.round(size * 0.2), opacity: loaded ? 1 : 0 }]} />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  inline: { marginRight: 4 },
  inlineWeb: { verticalAlign: "middle", position: "relative", top: -1 } as object,
  globe: { position: "absolute", left: 0, top: 0, alignItems: "center", justifyContent: "center" },
});
