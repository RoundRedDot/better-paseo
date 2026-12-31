import React, { useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ReleaseDetails } from "../shared/update-check";
import { resolveReleaseContentLanguage, type SupportedLocale } from "../shared/i18n";
import { remoteText } from "./i18n/overlay";
import { SafeInset } from "./ui/safe-inset";
import { selectionColorProps } from "./components/text-selection";

type Props = {
  version: string;
  details: ReleaseDetails;
  language: SupportedLocale;
  colors: Pick<PluginTheme["colors"], "foreground" | "foregroundMuted" | "surface0" | "surface2" | "border" | "accent">;
};
type Screenshot = ReleaseDetails["sections"][number]["images"][number];

export function ReleaseDetailsButton(props: Props) {
  const [open, setOpen] = useState(false);
  const { colors, language, version } = props;
  return <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
    <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: "600", color: colors.foreground }}>{version}</Text>
    <Pressable accessibilityRole="button" testID={`release-details-${version}`} onPress={() => setOpen(true)} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}>
      <Text style={{ color: colors.accent, fontWeight: "500" }}>{language === "zh" ? "查看详情" : remoteText(language, "releaseChrome.viewDetails", "View details")} ›</Text>
    </Pressable>
    {open && <ReleaseReader {...props} onClose={() => setOpen(false)} />}
  </View>;
}

function ScreenshotView({ image, language, expanded }: { image: Screenshot; language: Props["language"]; expanded?: boolean }) {
  const [failed, setFailed] = useState(false);
  const contentLang = resolveReleaseContentLanguage(language);
  const uri = "https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/" + image.file;
  if (failed) return <Text style={{ color: "#555", backgroundColor: "white", padding: 12 }}>
    {image.alt[contentLang]} · {language === "zh" ? "图片加载失败" : remoteText(language, "releaseChrome.imageUnavailable", "Image unavailable")}
  </Text>;
  return <Image source={{ uri }} accessibilityLabel={image.alt[contentLang]} resizeMode="contain" onError={() => setFailed(true)}
    style={expanded ? { width: image.width, height: image.height } : { width: "100%", aspectRatio: image.width / image.height }} />;
}

export function ReleaseReader({ version, details, language, colors, onClose }: Props & { onClose(): void }) {
  const { width } = useWindowDimensions();
  const [panelWidth, setPanelWidth] = useState(0);
  const wide = panelWidth >= 900;
  const gutter = width < 600 ? 12 : 24;
  const macWindow = (globalThis as { paseoDesktop?: { windowChromeMode?: string } }).paseoDesktop?.windowChromeMode === "native-mac";
  const zh = language === "zh";
  const contentLang = resolveReleaseContentLanguage(language);
  const scroll = useRef<ScrollView>(null);
  const positions = useRef<number[]>([]);
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState<Screenshot | null>(null);
  const close = () => zoom ? setZoom(null) : onClose();
  const text = { color: colors.foreground, fontSize: 16, lineHeight: 26 };
  const secondary = { color: colors.foregroundMuted, fontSize: 13, lineHeight: 20 };
  return <Modal visible transparent presentationStyle="overFullScreen" onRequestClose={close}>
    <SafeInset style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }}>
      <View style={{ flex: 1, marginHorizontal: gutter, marginVertical: macWindow ? 40 : gutter, alignItems: "center", justifyContent: "center" }}>
        <View testID="release-reader" onLayout={event => setPanelWidth(event.nativeEvent.layout.width)}
          style={{ flex: 1, width: "100%", maxWidth: 1040, maxHeight: 760, overflow: "hidden", backgroundColor: colors.surface0, borderRadius: 12, borderColor: colors.border, borderWidth: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 52, minHeight: 48, borderBottomWidth: 1, borderColor: colors.border }}>
            <Text testID="release-window-title" numberOfLines={1} style={{ ...secondary, flexShrink: 1, textAlign: "center", fontWeight: "600" }}>{zoom ? zoom.alt[contentLang] : zh ? "Better Paseo 更新内容" : remoteText(language, "releaseChrome.updatesTitle", "Better Paseo updates")}</Text>
            <Pressable accessibilityRole="button" testID="release-close" accessibilityLabel={zh ? "关闭" : remoteText(language, "releaseChrome.close", "Close")} onPress={close} style={{ position: "absolute", right: 8, width: 44, height: 44, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: colors.foreground, fontSize: 24 }}>×</Text>
            </Pressable>
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1, flexDirection: "row", alignSelf: "center", width: "100%", maxWidth: 1056 }} aria-hidden={!!zoom}>
              {wide && <ScrollView testID="release-contents" style={{ width: 232, flexGrow: 0 }} contentContainerStyle={{ paddingTop: 40, paddingHorizontal: 16, paddingBottom: 32, gap: 4 }}>
                {details.sections.map((section, index) => <Pressable key={index} accessibilityRole="button" accessibilityState={{ selected: active === index }}
                  onPress={() => scroll.current?.scrollTo({ y: index ? positions.current[index]! : 0, animated: false })}
                  style={{ paddingVertical: 9, paddingHorizontal: 12, borderLeftWidth: 2, borderLeftColor: active === index ? colors.accent : "transparent", borderTopRightRadius: 6, borderBottomRightRadius: 6, backgroundColor: active === index ? colors.surface2 : "transparent" }}>
                  <Text style={{ color: active === index ? colors.foreground : colors.foregroundMuted, fontSize: 14, lineHeight: 20, fontWeight: active === index ? "600" : "400" }}>{section.title[contentLang]}</Text>
                </Pressable>)}
              </ScrollView>}
              <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ alignSelf: "center", width: "100%", maxWidth: 824, paddingHorizontal: wide ? 48 : 20, paddingTop: wide ? 40 : 28, paddingBottom: 80 }}
                scrollEventThrottle={32} onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
                  const end = contentOffset.y + layoutMeasurement.height >= contentSize.height - 2;
                  setActive(end ? details.sections.length - 1 : Math.max(0, positions.current.findLastIndex(y => y <= contentOffset.y + 10)));
                }}>
                <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: wide ? 36 : 28, lineHeight: wide ? 44 : 36, fontWeight: "600", marginBottom: 8 }}>Better Paseo {version}</Text>
                <Text style={secondary}>{details.subtitle[contentLang]}</Text>
                {details.sections.map((section, index) => <View key={index} onLayout={event => { positions.current[index] = event.nativeEvent.layout.y; }}
                  style={{ marginTop: wide ? 32 : 24, paddingTop: wide ? 24 : 20, borderTopWidth: 1, borderColor: colors.border, gap: 12 }}>
                  <Text accessibilityRole="header" style={{ ...text, fontSize: wide ? 22 : 20, lineHeight: wide ? 30 : 28, fontWeight: "600" }}>{section.title[contentLang]}</Text>
                  <Text selectable {...selectionColorProps()} style={text}>{section.body[contentLang]}</Text>
                  {section.images.length > 0 && <View style={{ flexDirection: "row", justifyContent: "center", gap: 12 }}>
                    {section.images.map((image, imageIndex) => <Pressable testID={`release-image-${index}-${imageIndex}`} key={image.file} accessibilityRole="button" accessibilityLabel={image.alt[contentLang]}
                      onPress={() => setZoom(image)} style={{ flex: 1, maxWidth: image.width, borderRadius: 10, overflow: "hidden", borderWidth: 1, borderColor: colors.border }}>
                      <ScreenshotView image={image} language={language} />
                    </Pressable>)}
                  </View>}
                  {section.caption && <Text style={secondary}>{section.caption[contentLang]}</Text>}
                </View>)}
              </ScrollView>
            </View>
            {zoom && <ScrollView testID="release-zoom" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "#171719" }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
              <ScrollView horizontal contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
                <Pressable accessibilityRole="button" onPress={close}><ScreenshotView image={zoom} language={language} expanded /></Pressable>
              </ScrollView>
            </ScrollView>}
          </View>
        </View>
      </View>
    </SafeInset>
  </Modal>;
}
