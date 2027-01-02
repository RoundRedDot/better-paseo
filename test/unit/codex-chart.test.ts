import { describe, expect, it } from "vitest";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { chartPlot, chartValue, parseChart } from "../../client/components/markdown/codex-chart";
import { lexBlock } from "../../client/components/markdown/lex";

const spec = {
  chartType: "bar", meta: { title: "Usage", description: "Daily change" }, xKey: "day",
  series: [{ dataKey: "amount", label: "Amount", valueSuffix: "%" }],
  data: [{ day: 1, amount: -2 }, { day: 2, amount: 0 }, { day: 5, amount: 2 }],
};
const marker = (content: unknown) => "\uE200genui\uE202" + JSON.stringify({ charts_widget_v2: { content } }) + "\uE201";

describe("Codex chart widgets", () => {
  it("formats selected values without altering the source data", () => {
    for (const [valueFormat, amount, expected] of [
      ["compact", 1250, "1.3K"], ["compact", -999950, "-1M"], ["compact", 0, "0"],
      ["integer", -2.5, "-3"], ["raw", 12345.67, "12345.67"], ["unknown", 42.5, "42.5"],
    ] as const) {
      const chart = parseChart({ content: { ...spec, series: [{ dataKey: "amount", valueFormat }], data: [{ day: 1, amount }] } })!;
      expect(chartValue(amount, chart.series[0]!.format)).toBe(expected);
      expect(chart.rows[0]!.values[0]).toBe(amount);
    }
  });

  it("leaves incomplete, unsupported and quoted content literal", () => {
    const text = marker(spec);
    expect(lexBlock(text)[0]).toMatchObject({ kind: "chart", chart: { type: "bar" } });
    expect(lexBlock(text, false, false)[0]?.type).toBe("paragraph");
    for (const value of [text.slice(0, -1), "~~~\n" + text + "\n~~~", "prefix " + text,
      marker(null), marker({ ...spec, chartType: "map" }), marker({ ...spec, data: [] }),
      marker({ ...spec, data: [{ day: "Mon", amount: null }] }),
      marker({ ...spec, chartType: "pie", nameKey: "day", valueKey: "amount" }),
      marker({ ...spec, chartType: "scatter", data: [{ day: "Mon", amount: 1 }] })]) {
      expect(lexBlock(value).some(t => t.type === "codex")).toBe(false);
    }
  });

  it("keeps signed bars on the correct side of zero in both layouts", () => {
    for (const layout of ["horizontal", "vertical"]) {
      const plot = chartPlot(parseChart({ content: { ...spec, layout } })!, false);
      expect([plot.low, plot.high]).toEqual([-2, 2]);
      expect(plot.pick(315, 1)).toBe(layout === "vertical" ? 0 : 2);
      expect(plot.svg).toContain(layout === "vertical" ? "H6" : "V194");
      expect(plot.svg).toContain(layout === "vertical" ? "H314" : "V6");
    }
  });

  it("scales numeric scatter x values and keeps lines in row order", () => {
    const plot = (chartType: string) => chartPlot(parseChart({ content: { ...spec, chartType } })!, true);
    expect(plot("scatter").pick(83, 100)).toBe(1);
    expect(plot("scatter").svg).toContain('stroke-dasharray="4 3"');
    expect(plot("scatter").svg).toContain('cx="83"');
    expect(plot("line").svg).toContain("M6 194L160 100L314 6");
  });

  it("draws a complete circle, empty pie and fractional slices without invalid coordinates", () => {
    for (const amounts of [[0, 0], [0, 1], [1, 3]]) {
      const content = { ...spec, chartType: "pie", nameKey: "day", valueKey: "amount",
        data: amounts.map((amount, day) => ({ day, amount })) };
      const plot = chartPlot(parseChart({ content })!, true);
      expect(plot.svg).not.toMatch(/NaN|Infinity/);
      if (plot.total) expect(plot.svg).toContain('fill="none"');
      expect(plot.pick(160, 100)).toBe(-1);
      expect(plot.pick(100, 100)).toBe(plot.total ? 1 : -1);
      if (plot.total === 4) expect(plot.pick(190, 70)).toBe(0);
    }
  });

  it.each(["bar", "line", "pie", "scatter"])("keeps %s geometry within host limits and excludes message markup", chartType => {
    const content = { ...spec, chartType, nameKey: "day", valueKey: "amount",
      meta: { title: "<script>test</script>" }, data: Array.from({ length: 512 }, (_, day) => ({ day, amount: day + 1 })) };
    const plot = chartPlot(parseChart({ content })!, false);
    expect(findSvgIconProblem(plot.svg)).toBeNull();
    expect(plot.svg).not.toMatch(/script|NaN|Infinity/);
  });
});
