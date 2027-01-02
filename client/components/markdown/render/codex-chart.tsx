import React, { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { chartColor, chartPlot, chartValue, type Chart } from "../codex-chart";

export function CodexChart({ chart, tokens, zh }: { chart: Chart; tokens: ExtendedThemeTokens; zh: boolean }) {
  const [width, setWidth] = useState(0);
  const [index, select] = useState<number>();
  const [showData, setShowData] = useState(false);
  const { rows, series, type, horizontal } = chart;
  const pie = type === "pie";
  const lastByDefault = type === "line" || (type === "bar" && !horizontal);
  const selected = index !== undefined && rows[index] ? index : lastByDefault ? rows.length - 1 : 0;
  const plot = useMemo(() => chartPlot(chart, tokens.isDark, selected), [chart, tokens.isDark, selected]);
  const text = { color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: 14, lineHeight: 20 };
  const muted = { ...text, color: tokens.foregroundMuted, fontSize: 12, lineHeight: 17 };
  const height = pie ? width : width * 200 / 320;
  const format = (value: number, j: number, exact = false) => {
    const field = series[j]!;
    return `${field.prefix}${chartValue(value, exact ? "raw" : field.format)}${field.suffix}`;
  };
  const current = rows[selected]!;
  const single = series.length === 1;
  const seriesValues = (i: number, exact: boolean) => rows[i]!.values.map((value, j) =>
    <View key={j} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: chartColor(pie ? i : j, tokens.isDark) }} />
      <Text style={{ ...muted, flex: 1 }}>{series[j]!.label}</Text>
      <Text style={{ ...text, maxWidth: "62%", fontWeight: "600", fontVariant: ["tabular-nums"] }}>{format(value, j, exact)}</Text>
    </View>);
  const axisLabels = horizontal ? [plot.low, plot.high] : type === "scatter"
    ? (plot.minX === plot.maxX ? [plot.minX] : [plot.minX, plot.maxX])
    : rows.map(row => row.x);
  const sideLegend = pie && rows.length <= 5;
  const stride = Math.max(1, Math.ceil(rows.length / Math.max(1, Math.floor(height / 18))));
  const legend = pie && <View style={sideLegend ? { width: "54%" } : { flexDirection: "row", flexWrap: "wrap" }}>
    {rows.map((row, i) => <Pressable key={i} accessibilityRole="button" accessibilityState={{ selected: selected === i }}
      testID={`codex-chart-slice-${i}`} onPress={() => select(i)}
      style={{ flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 5, minHeight: 44,
        paddingHorizontal: 6, borderRadius: 6, backgroundColor: i === selected ? tokens.v2.surface2 : undefined }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: chartColor(i, tokens.isDark) }} />
      <Text style={{ ...muted, flexShrink: 1, flexGrow: 1 }}>{row.x}</Text>
      <Text style={{ ...text, maxWidth: "52%", fontVariant: ["tabular-nums"] }}>{format(row.values[0]!, 0)}</Text>
    </Pressable>)}
  </View>;
  return <View testID="codex-chart" style={{ padding: 12, gap: 8 }}>
    <Text style={{ ...text, fontWeight: "600", fontSize: 16, lineHeight: 22 }}>{chart.title}</Text>
    {!!chart.description && <Text style={muted}>{chart.description}</Text>}
    <View testID="codex-chart-readout" style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        {single && <Text style={{ ...text, fontSize: 22, lineHeight: 28, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
          {format(current.values[0]!, 0)}
        </Text>}
        <Text style={muted}>{current.x}{pie && plot.total > 0 ? ` · ${(current.values[0]! / plot.total * 100).toFixed(1)}%` : ""}</Text>
        {single && !pie && <Text style={muted}>{series[0]!.label}</Text>}
      </View>
      {!single && seriesValues(selected, false)}
    </View>
    <View style={{ width: "100%", maxWidth: pie && !sideLegend ? 240 : 560, alignSelf: "center",
      alignItems: pie ? "center" : "flex-start", flexDirection: "row", gap: sideLegend ? 8 : 0 }}>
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
            const i = pie ? plot.pick(60 + x * 200 / width, y * 200 / width) : plot.pick(x * 320 / width, y * 320 / width);
            if (i >= 0) select(i);
          }}>
          {pie && plot.total > 0 && <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0,
            left: "24%", right: "24%", justifyContent: "center" }}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={{ ...text, fontWeight: "600", textAlign: "center" }}>{format(plot.total, 0, true)}</Text>
          </View>}
          {width > 0 && <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0 }}>
            <Icon icon={{ svg: plot.svg }} size={width} color={tokens.foreground} />
          </View>}
        </Pressable>
        {!pie && <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {axisLabels.map((label, i) => {
            if (axisLabels.length > Math.max(2, width / 55) && i !== 0 && i !== axisLabels.length - 1) return null;
            return <Text key={i} numberOfLines={1} style={{ ...muted, flex: 1,
              color: !horizontal && type !== "scatter" && i === selected ? tokens.foreground : tokens.foregroundMuted,
              textAlign: (type === "bar" && !horizontal && axisLabels.length <= width / 55) || axisLabels.length === 1
                ? "center" : i === 0 ? "left" : i === axisLabels.length - 1 ? "right" : "center" }}>{label}</Text>;
          })}
        </View>}
      </View>
      {sideLegend && legend}
    </View>
    {!!chart.axis && <Text style={{ ...muted, textAlign: "center" }}>{chart.axis}</Text>}
    {pie && !plot.total && <Text style={muted}>{zh ? "总计为零" : "Total is zero"}</Text>}
    {pie && !sideLegend && legend}
    <Pressable testID="codex-chart-data" accessibilityRole="button" accessibilityState={{ expanded: showData }}
      onPress={() => setShowData(!showData)} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8,
        borderTopWidth: 1, borderTopColor: tokens.v2.border, backgroundColor: tokens.v2.surface1,
        marginHorizontal: -12, paddingHorizontal: 12, marginBottom: showData || chart.footer ? 0 : -12 }}>
      <Icon icon={{ svg: '<svg viewBox="0 0 16 16"><path d="M1 2H15V14H1ZM1 6H15M1 10H15M6 6V14" fill="none" stroke="currentColor"/></svg>' }} size={14} color={tokens.foregroundMuted} />
      <Text style={{ ...muted, flex: 1 }}>{showData ? (zh ? "收起数据" : "Hide data") : (zh ? "查看全部数据" : "Show all data")}</Text>
      <Text style={muted}>{rows.length}{zh ? " 项" : ""}</Text>
      <Icon name={showData ? "ChevronUp" : "ChevronDown"} size={14} color={tokens.foregroundMuted} />
    </Pressable>
    {showData && rows.map((row, i) =>
      <View key={i} testID={i === selected ? "codex-chart-selected-row" : undefined}
        style={{ padding: 8, gap: 4, borderRadius: 6, backgroundColor: i === selected ? tokens.accentBg : undefined,
          flexDirection: single ? "row" : "column" }}>
        <Text style={{ ...text, flexShrink: 1, maxWidth: single ? "50%" : "100%" }}>{row.x}</Text>
        {single ? <Text style={{ ...text, flex: 1, textAlign: "right", fontVariant: ["tabular-nums"] }}>
          {format(row.values[0]!, 0, true)}
        </Text> : seriesValues(i, true)}
      </View>)}
    {!!chart.footer && <Text style={muted}>{chart.footer}</Text>}
  </View>;
}
