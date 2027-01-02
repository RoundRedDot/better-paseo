import React, { memo, useCallback, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { withAlpha, type ExtendedThemeTokens } from "./theme-tokens";
import { parseWebLink, webResultTitle, type WebLink } from "../tools/web-link";
import { truncateMiddle } from "../paths/truncate-middle";
import { DISCLOSURE_HEADER, RowIcon, RowText } from "../ui/disclosure-header";
import { openLink } from "./open-link";
import { unselectable } from "./selection";
import { faviconFailed, faviconLoaded, settleFavicon, siteFaviconUrl } from "./favicon-cache";
import { publicHost } from "../../shared/public-host";
import { FaviconPlate } from "./favicon-plate";

/**
 * A site's favicon, asked of the site itself. A globe stands in while it
 * loads and stays when the site has none; the favicon replaces it only once
 * drawn, so a transparent icon never shows the globe through it.
 *
 * The host comes from search results, which are untrusted text. Only a public
 * name is asked, so drawing a row never requests this machine or the local
 * network. A name that fails `publicHost` keeps the globe, as the prose
 * renderers do.
 */
export const Favicon = memo(function Favicon({ host, size, tokens }: {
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
  // A host that is not a public name is never asked, so it ends where a site
  // without a favicon ends: the globe on its own, in the row's own flow.
  const refused = failed || !publicHost(host);
  const globe = (
    <View testID="web-favicon-globe" accessible={false} style={[styles.tile, frame, !refused ? styles.under : null]}>
      <RowIcon name="Globe" size={size} color={tokens.foregroundMuted} />
    </View>
  );
  if (refused) return globe;
  return (
    <View accessible={false} style={frame}>
      {loaded ? null : globe}
      {tokens.isDark && loaded ? <FaviconPlate size={size} /> : null}
      <Image testID="web-favicon-image" accessible={false} source={{ uri: siteFaviconUrl(host) }} onError={onError} onLoad={onLoad}
        resizeMode="contain" style={{ width: size, height: size, borderRadius: size / 2, opacity: loaded ? 1 : 0 }} />
    </View>
  );
});

const STACK_MAX = 3;

/** Up to three sites a search drew from, as a row's meta lead. */
export const FaviconStack = memo(function FaviconStack({ hosts, tokens }: {
  hosts: readonly string[]; tokens: ExtendedThemeTokens;
}) {
  if (hosts.length === 0) return null;
  // Leave one point of separation outside the dark plate as well.
  const edge = tokens.isDark ? -2 : -1;
  return (
    <View testID="web-favicon-stack" accessible={false} style={styles.stack}>
      {hosts.slice(0, STACK_MAX).map((host, index) => (
        <View key={host} style={index > 0 ? styles.overlap : undefined}>
          {index > 0 ? <View style={{ position: "absolute", top: edge, bottom: edge, left: edge, right: edge,
            borderRadius: 7 - edge, backgroundColor: tokens.surface0 }} /> : null}
          <Favicon host={host} size={14} tokens={tokens} />
        </View>
      ))}
    </View>
  );
});

/**
 * Keep the domain visible beside a page title or a long path.
 */
export function WebLinkTarget({ link, tokens, budget, fontSize, lineHeight }: {
  link: WebLink & { title?: string }; tokens: ExtendedThemeTokens; budget: number; fontSize: number; lineHeight: number;
}) {
  const pathBudget = Math.max(8, budget - link.host.length);
  return (
    <View testID="web-link-target" style={styles.target}>
      {link.title ? (
        <RowText part="target" selectable={false} numberOfLines={1}
          style={[unselectable, styles.path, { fontFamily: tokens.fontUi, fontSize, lineHeight }]}>
          {link.title}
        </RowText>
      ) : null}
      <RowText part={link.title ? "meta" : "target"} selectable={false} numberOfLines={1}
        style={[unselectable, styles.host, link.title ? styles.source : null, { fontFamily: tokens.fontUi, fontSize, lineHeight }]}>
        {link.host}
      </RowText>
      {!link.title && link.path ? (
        <RowText part="meta" selectable={false} numberOfLines={1}
          style={[unselectable, styles.path, { fontFamily: tokens.fontMono, fontSize, lineHeight }]}>
          {truncateMiddle(link.path, pathBudget)}
        </RowText>
      ) : null}
    </View>
  );
}

/**
 * The row's own way out to the page: an up-right arrow that opens the address
 * in the system browser. It takes the press, so the row does not toggle.
 */
export function OpenLinkButton({ href, compact }: { href: string; compact: boolean }) {
  const link = parseWebLink(href);
  if (!link) return null;
  // A phone's finger needs 44pt; the arrow itself stays row-sized.
  const slop = compact ? 8 : 0;
  return (
    <Pressable testID="web-link-open" accessibilityRole="link" accessibilityLabel={`Open ${link.host} in browser`}
      onPress={(event) => { event.stopPropagation(); openLink(link.href); }}
      hitSlop={slop > 0 ? { top: slop, bottom: slop, left: slop, right: slop } : undefined}
      style={({ pressed }) => [styles.open, compact ? styles.openCompact : null, pressed ? { opacity: 0.5 } : null]}>
      <RowIcon name="ArrowUpRight" size={DISCLOSURE_HEADER.icon} />
    </Pressable>
  );
}

/**
 * One search result: favicon and title, then its domain and path, and the
 * same up-right arrow an address row ends with. The whole row opens it.
 */
export const WebResultRow = memo(function WebResultRow({ title, url, tokens, titleStyle, metaSize }: {
  title: string; url: string; tokens: ExtendedThemeTokens; titleStyle: object; metaSize: number;
}) {
  const link = parseWebLink(url);
  const onPress = useCallback(() => openLink(url), [url]);
  const host = link?.host ?? url;
  const shownTitle = webResultTitle(title, url, host);
  return (
    <Pressable testID="web-result-row" accessibilityRole="link" accessibilityLabel={shownTitle ? `${shownTitle} ${host}` : url}
      onPress={onPress} style={({ pressed }) => [styles.result, pressed && { backgroundColor: tokens.row.hover }]}>
      {link ? <View style={styles.resultIcon}><Favicon host={link.host} size={16} tokens={tokens} /></View> : null}
      <View style={styles.resultText}>
        {shownTitle ? <Text selectable={false} numberOfLines={2} style={[unselectable, titleStyle]}>{shownTitle}</Text> : null}
        <Text selectable={false} numberOfLines={1} style={[unselectable, shownTitle ? { fontSize: metaSize, lineHeight: Math.round(metaSize * 1.4) } : titleStyle]}>
          <Text style={{ fontFamily: tokens.fontUi, fontWeight: "500", color: withAlpha(tokens.foreground, 0.78) }}>{host}</Text>
          {link?.path ? (
            <Text style={{ fontFamily: tokens.fontMono, fontSize: metaSize - 0.5, color: tokens.foregroundMuted }}>{link.path}</Text>
          ) : null}
        </Text>
      </View>
      <View testID="web-result-open" accessible={false} style={styles.resultArrow}>
        <RowIcon name="ArrowUpRight" size={DISCLOSURE_HEADER.icon} color={tokens.foregroundMuted} />
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center" },
  under: { position: "absolute", left: 0, top: 0 },
  stack: { flexDirection: "row", alignItems: "center", marginRight: 6 },
  overlap: { marginLeft: -5 },
  target: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0 },
  // The weight a result row gives its domain, so both read as one style.
  host: { flexShrink: 0, maxWidth: "60%", fontWeight: "500" },
  source: { maxWidth: "45%", fontWeight: "400" },
  path: { flexShrink: 1, minWidth: 0 },
  open: { width: 24, height: 24, alignItems: "center", justifyContent: "center", marginLeft: -DISCLOSURE_HEADER.gap },
  openCompact: { width: 28, height: 28 },
  result: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 6, borderRadius: 6 },
  resultIcon: { paddingTop: 2 },
  resultText: { flex: 1, minWidth: 0, gap: 1 },
  resultArrow: { alignSelf: "center", width: 28, alignItems: "center" },
});
