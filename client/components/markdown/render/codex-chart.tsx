import React, { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { chartColor, chartPlot, chartValue, type Chart } from "../codex-chart";

export function CodexChart({ chart, tokens, zh }: { chart: Chart; tokens: ExtendedThemeTokens; zh: boolean }) {
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [showData, setShowData] = useState(false);
  const { rows, series, type, horizontal } = chart;
  const pie = type === "pie";
  const plot = useMemo(() => chartPlot(chart, tokens.isDark), [chart, tokens.isDark]);
  const selected = rows[index] ? index : 0;
  const text = { color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: 14, lineHeight: 20 };
  const muted = { ...text, color: tokens.foregroundMuted, fontSize: 12, lineHeight: 17 };
  const height = width * 200 / 320;
  const select = (i: number) => { setIndex(i); setShowData(false); };
  const format = (value: number, j: number) => {
    const field = series[j]!;
    return `${field.prefix}${chartValue(value, showData ? "raw" : field.format)}${field.suffix}`;
  };
  const readout = (i: number) => {
    const row = rows[i]!;
    return <View key={i} style={{ gap: 3 }}>
      <Text style={{ ...text, fontWeight: "600" }}>{row.x}</Text>
      {row.values.map((value, j) => <View key={j} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: chartColor(pie ? i : j, tokens.isDark) }} />
        <Text style={{ ...muted, flex: 1 }}>{series[j]!.label}</Text>
        <Text style={{ ...text, maxWidth: "62%", fontVariant: ["tabular-nums"] }}>{format(value, j)}</Text>
      </View>)}
    </View>;
  };
  const axisLabels = horizontal ? [plot.low, plot.high] : type === "scatter"
    ? (plot.minX === plot.maxX ? [plot.minX] : [plot.minX, plot.maxX])
    : rows.map(row => row.x);
  const stride = Math.max(1, Math.ceil(rows.length / Math.max(1, Math.floor(height / 18))));
  return <View testID="codex-chart" style={{ padding: 12, gap: 8 }}>
    <Text style={{ ...text, fontWeight: "600", fontSize: 16, lineHeight: 22 }}>{chart.title}</Text>
    {!!chart.description && <Text style={muted}>{chart.description}</Text>}
    <View style={{ width: "100%", maxWidth: pie ? 360 : 560, alignSelf: "center", flexDirection: "row" }}>
      {!pie && <View style={{ height, width: horizontal ? "30%" : "17%", justifyContent: "space-between" }}>
        {horizontal ? rows.map((row, i) => i % stride === 0 &&
          <Text key={i} numberOfLines={1} style={{ ...muted, position: "absolute", right: 3, maxWidth: "100%",
            top: height * (.03 + .94 * (i + .5) / rows.length) - 8 }}>{row.x}</Text>)
          : [plot.high, plot.low].map(n => <Text key={n} numberOfLines={1} adjustsFontSizeToFit
            style={{ ...muted, textAlign: "right" }}>{n}</Text>)}
      </View>}
      <View style={{ flex: 1, minWidth: 0 }} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        <Pressable testID="codex-chart-plot" accessibilityRole="button" accessibilityLabel={chart.title}
          style={{ height, overflow: "hidden" }} onPress={({ nativeEvent }) => {
            // Web Pressable forwards a click. The SVG ignores pointers, so offsets are plot-relative.
            const click = nativeEvent as unknown as MouseEvent;
            const x = Platform.OS === "web" ? click.offsetX : nativeEvent.locationX;
            const y = Platform.OS === "web" ? click.offsetY : nativeEvent.locationY;
            const i = plot.pick(x * 320 / width, y * 320 / width);
            if (i >= 0) select(i);
          }}>
          {width > 0 && <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0 }}>
            <Icon icon={{ svg: plot.svg }} size={width} color={tokens.foreground} />
          </View>}
        </Pressable>
        {!pie && <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {axisLabels.map((label, i) => {
            if (axisLabels.length > Math.max(2, width / 55) && i !== 0 && i !== axisLabels.length - 1) return null;
            return <Text key={i} numberOfLines={1} style={{ ...muted, flex: 1,
              textAlign: (type === "bar" && !horizontal && axisLabels.length <= width / 55) || axisLabels.length === 1
                ? "center" : i === 0 ? "left" : i === axisLabels.length - 1 ? "right" : "center" }}>{label}</Text>;
          })}
        </View>}
      </View>
    </View>
    {!!chart.axis && <Text style={{ ...muted, textAlign: "center" }}>{chart.axis}</Text>}
    {pie && !plot.total && <Text style={muted}>{zh ? "总计为零" : "Total is zero"}</Text>}
    {pie && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {rows.map((row, i) => <Pressable key={i} accessibilityRole="button" onPress={() => select(i)}
        style={{ flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 5, minHeight: 28 }}>
        <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: chartColor(i, tokens.isDark) }} />
        <Text style={{ ...muted, flexShrink: 1 }}>{row.x}</Text>
      </Pressable>)}
    </View>}
    <View style={{ borderTopWidth: 1, borderTopColor: tokens.v2.border, paddingTop: 8, gap: 10 }}>
      {showData ? rows.map((_, i) => readout(i)) : readout(selected)}
    </View>
    <Pressable testID="codex-chart-data" accessibilityRole="button" accessibilityState={{ expanded: showData }}
      onPress={() => setShowData(!showData)} style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Text style={muted}>{showData ? (zh ? "收起数据" : "Hide data") : (zh ? "查看全部数据" : "Show all data")}</Text>
      <Icon name={showData ? "ChevronUp" : "ChevronDown"} size={14} color={tokens.foregroundMuted} />
    </Pressable>
    {!!chart.footer && <Text style={muted}>{chart.footer}</Text>}
  </View>;
}
