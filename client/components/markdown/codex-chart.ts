type Series = { key: string; label: string; prefix: string; suffix: string; format?: "compact" | "integer" | "raw" };

export function chartValue(value: number, format: Series["format"]): string {
  if (format === "integer") return String(Number(value.toFixed(0)));
  if (format !== "compact" || Math.abs(value) < 1000) return String(value);
  const units = ["", "K", "M", "B", "T"];
  let i = 0;
  while (Math.abs(value) >= 999.95 && i < units.length - 1) {
    value /= 1000;
    i++;
  }
  return Number(value.toFixed(1)) + units[i]!;
}
export interface Chart {
  type: "bar" | "line" | "scatter" | "pie";
  horizontal: boolean;
  title: string;
  description: string;
  footer: string;
  axis: string;
  series: Series[];
  rows: { x: string | number; values: number[] }[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function optionalText(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function parseChart(widget: unknown): Chart | undefined {
  if (!record(widget) || !record(widget.content)) return;
  const { chartType: type, meta, data, series, xKey, xAxisLabel, layout, nameKey, valueKey } = widget.content;
  if (type !== "bar" && type !== "line" && type !== "scatter" && type !== "pie") return;
  if (!record(meta) || typeof meta.title !== "string" || !meta.title.trim()) return;
  const pie = type === "pie";
  const x = pie ? nameKey : xKey;
  if (typeof x !== "string" || !x || !Array.isArray(data) || !data.length) return;
  if (!Array.isArray(series) || !series.length || (pie && (series.length !== 1 || !valueKey))) return;
  // Bound the number of marks before building a host SVG (64 KiB limit).
  if (series.length * data.length > 512 || series.length > 32) return;
  const fields: Series[] = [];
  for (const field of series) {
    if (!record(field) || typeof field.dataKey !== "string" || !field.dataKey) return;
    if (pie && field.dataKey !== valueKey) return;
    const label = optionalText(field.label) || field.dataKey;
    const unit = optionalText(field.axisLabel);
    const format = field.valueFormat;
    fields.push({ format: format === "integer" || format === "compact" || format === "raw" ? format : undefined,
      key: field.dataKey, label: unit && unit !== label ? `${label} (${unit})` : label,
      prefix: optionalText(field.valuePrefix), suffix: optionalText(field.valueSuffix) });
  }
  const rows: Chart["rows"] = [];
  for (const row of data) {
    if (!record(row)) return;
    const category = row[x];
    if (!(typeof category === "number" && Number.isFinite(category)) &&
        !(type !== "scatter" && typeof category === "string" && category.trim())) return;
    const values: number[] = [];
    for (const field of fields) {
      const value = row[field.key];
      if (typeof value !== "number" || !Number.isFinite(value) || (pie && value < 0)) return;
      values.push(value);
    }
    rows.push({ x: category, values });
  }
  const values = rows.flatMap(row => row.values);
  if (!Number.isFinite(Math.max(...values) - Math.min(...values))) return;
  if (type === "scatter") {
    const xs = rows.map(row => Number(row.x));
    if (!Number.isFinite(Math.max(...xs) - Math.min(...xs))) return;
  }
  if (pie && !Number.isFinite(values.reduce((sum, n) => sum + n, 0))) return;
  return { type, horizontal: type === "bar" && layout === "vertical", title: meta.title,
    description: optionalText(meta.description), footer: optionalText(meta.footer),
    axis: pie ? "" : optionalText(xAxisLabel), series: fields, rows };
}

export function chartColor(index: number, dark: boolean): string {
  const colors = dark ? ["#80afff", "#4dd5b4", "#ffb967", "#c5a0ff", "#ff869e", "#70d5ef"]
    : ["#3269cd", "#078475", "#bc650e", "#8650c7", "#ca4366", "#187ea7"];
  return colors[index % colors.length]!;
}

const round = (n: number) => Math.round(n * 100) / 100;

// The host draws square SVGs. Only the top 320 × 200 is visible.
// All labels are native text. Never interpolate message strings into SVG.
export function chartPlot(chart: Chart, dark: boolean, selected = 0) {
  const { type, rows, horizontal } = chart;
  const colors = (i: number) => chartColor(i, dark);
  const values = rows.flatMap(row => row.values);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const top = high === low ? 1 : high;
  const scale = (v: number) => (v - low) / (top - low);
  const xs = type === "scatter" ? rows.map(row => Number(row.x)) : [0];
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const count = rows.length;
  const total = type === "pie" ? values.reduce((a, b) => a + b, 0) : 0;
  const parts: string[] = [];
  const points: { x: number; y: number; row: number }[] = [];
  const ends: number[] = [];
  if (type === "pie") {
    let sum = 0;
    const edge = (t: number) => `${round(160 + 78 * Math.sin(t * 2 * Math.PI))} ${round(100 - 78 * Math.cos(t * 2 * Math.PI))}`;
    if (!total) parts.push('<circle cx="160" cy="100" r="92" fill="none" stroke="#888888" stroke-width="2"/>');
    else values.forEach((value, i) => {
      const start = sum / total;
      sum += value;
      const end = sum / total;
      ends.push(end);
      if (!value) return;
      const stroke = `fill="none" stroke="${colors(i)}" stroke-width="${i === selected ? 32 : 23}"`;
      parts.push(value === total ? `<circle cx="160" cy="100" r="78" ${stroke}/>` :
        `<path ${stroke} d="M${edge(start)}A78 78 0 ${end - start > .5 ? 1 : 0} 1 ${edge(end)}"/>`);
    });
  } else {
    for (const t of [0, .25, .5, .75, 1, scale(0)]) {
      const path = horizontal ? `M${round(6 + 308 * t)} 6V194` : `M6 ${round(194 - 188 * t)}H314`;
      parts.push(`<path d="${path}" stroke="#888888" opacity="${t === scale(0) ? .65 : .2}"/>`);
    }
    chart.series.forEach((_, j) => {
      const color = colors(j);
      const line: string[] = [];
      const dots: string[] = [];
      rows.forEach((row, i) => {
        const value = scale(row.values[j]!);
        if (type === "bar") {
          const band = (horizontal ? 188 : 308) / count;
          const width = band * .76 / chart.series.length;
          const cross = 6 + band * (i + .12) + width * j;
          const start = horizontal ? 6 + 308 * scale(0) : 194 - 188 * scale(0);
          const end = horizontal ? 6 + 308 * value : 194 - 188 * value;
          const d = horizontal ? `M${round(start)} ${round(cross + width / 2)}H${round(end)}`
            : `M${round(cross + width / 2)} ${round(start)}V${round(end)}`;
          parts.push(`<path d="${d}" stroke="${color}" stroke-width="${round(width * .85)}"${i === selected ? "" : ' opacity=".45"'}/>`);
          return;
        }
        const position = type === "scatter" ? (maxX === minX ? .5 : (xs[i]! - minX) / (maxX - minX))
          : count === 1 ? .5 : i / (count - 1);
        const x = round(6 + 308 * position), y = round(194 - 188 * value);
        points.push({ x, y, row: i });
        line.push(`${x} ${y}`);
        if (i === selected && j === 0) parts.push(`<path d="M${x} 6V194" stroke="${color}" opacity=".45" stroke-dasharray="4 3"/>`);
        if (type === "scatter" || count <= 32 || i === selected) {
          dots.push(`<circle cx="${x}" cy="${y}" r="${i === selected ? 5 : 3.5}" fill="${color}"/>`);
        }
      });
      if (type === "line" && chart.series.length === 1 && count > 1 && count <= 128) {
        const zero = round(194 - 188 * scale(0));
        parts.push(`<path d="M6 ${zero}L${line.join("L")}V${zero}Z" fill="${color}" opacity=".09"/>`);
      }
      if (type === "line") parts.push(`<path d="M${line.join("L")}" fill="none" stroke="${color}" stroke-width="2.5"/>`);
      parts.push(...dots);
    });
  }
  function pick(x: number, y: number) {
    if (type === "pie") {
      if (Math.hypot(x - 160, y - 100) < 40) return -1;
      const angle = (Math.atan2(x - 160, 100 - y) / (2 * Math.PI) + 1) % 1;
      return ends.findIndex(end => angle < end);
    }
    if (type === "bar") {
      const ratio = horizontal ? (y - 6) / 188 : (x - 6) / 308;
      return Math.max(0, Math.min(count - 1, Math.floor(ratio * count)));
    }
    const distance = (p: typeof points[number]) => (x - p.x) ** 2 + (type === "scatter" ? (y - p.y) ** 2 : 0);
    return points.reduce((a, b) => distance(a) < distance(b) ? a : b).row;
  }
  return { svg: `<svg viewBox="${type === "pie" ? "60 0 200 200" : "0 0 320 320"}">${parts.join("")}</svg>`, pick, low, high: top, minX, maxX, total };
}
