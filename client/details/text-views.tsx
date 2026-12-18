import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { FlatList, Markdown, TextInput } from "@getpaseo/plugin/client/ui";
import { selectionColorProps } from "../components/text-selection";
import { renderDialectLine, renderShikiLine } from "../components/syntax-highlight";
import { useHighlightedLines } from "../highlight";
import type { DocumentProps } from "./text-file-panel";
import { diagramMarkdown, parseJsonRows, parseTable, visibleJsonRows } from "./text-formats";

type Props = Pick<DocumentProps, "text" | "path" | "zh" | "tokens">;
type Theme = Pick<Props, "tokens" | "zh">;

function Search({ tokens, zh, query, change }: Theme & { query: string; change: (value: string) => void }) {
  const label = zh ? "搜索" : "Search";
  return <TextInput accessibilityLabel={label} value={query} onChangeText={change} placeholder={label}
    placeholderTextColor={tokens.foregroundMuted} autoCapitalize="none" autoCorrect={false}
    style={{ color: tokens.foreground, padding: 10, borderBottomWidth: 1, borderColor: tokens.hostTheme.colors.border }} />;
}

function Empty({ tokens, zh }: Theme) {
  return <Text style={{ color: tokens.foregroundMuted, padding: 12 }}>{zh ? "没有匹配项" : "No matches"}</Text>;
}

export function JsonTree({ text, tokens, zh }: Props) {
  const rows = useMemo(() => parseJsonRows(text), [text]);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => new Set([0]));
  const visible = useMemo(() => rows && visibleJsonRows(rows, expanded, query), [rows, expanded, query]);
  if (!rows || !visible) return <Text style={{ padding: 12, color: tokens.danger }}>
    {zh ? "JSON 格式无效，请切换到源代码查看" : "Invalid JSON. Switch to Source to inspect it."}
  </Text>;
  return <>
    <Search tokens={tokens} zh={zh} query={query} change={setQuery} />
    <FlatList<number> style={{ flex: 1 }} data={visible} keyExtractor={String}
      ListEmptyComponent={<Empty tokens={tokens} zh={zh} />}
      renderItem={({ item }) => {
        const row = rows[item]!;
        const branch = row.end > item + 1;
        const open = !!query.trim() || expanded.has(item);
        const label = <Text selectable={!branch} {...selectionColorProps()} style={{ paddingVertical: 5, paddingLeft: 10 + Math.min(row.depth, 10) * 12,
          paddingRight: 8, fontFamily: tokens.fontMono, color: tokens.foreground }}>
          {branch ? open ? "▾ " : "▸ " : "  "}
          {row.label && <Text style={{ color: tokens.accent }}>{row.label}: </Text>}
          {row.value}
        </Text>;
        if (!branch || query.trim()) return label;
        return <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
          onPress={() => setExpanded(previous => {
            const next = new Set(previous);
            if (next.has(item)) next.delete(item);
            else next.add(item);
            return next;
          })}>{label}</Pressable>;
      }} />
  </>;
}

export function CodeView({ text, path, tokens, zh }: Props) {
  const [query, setQuery] = useState("");
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const visible = useMemo(() => {
    const needle = query.toLowerCase();
    return lines.flatMap((line, i) => !needle || line.toLowerCase().includes(needle) ? [i] : []);
  }, [lines, query]);
  const filename = path.split(/[\\/]/).pop()!;
  const highlighted = useHighlightedLines({ code: text, filename, dark: tokens.isDark });
  const dialect = /\.py[iwx]?$/i.test(filename) ? "python" : /\.(sh|bash|zsh|command)$/i.test(filename) ? "bash"
    : /\.(css|scss|sass|less)$/i.test(filename) ? "css" : "typescript";
  const { size, lineHeight } = tokens.typography.mono;
  const style = { fontSize: size, lineHeight, fontFamily: tokens.fontMono };
  return <>
    <Search tokens={tokens} zh={zh} query={query} change={setQuery} />
    <FlatList<number> style={{ flex: 1 }} data={visible} keyExtractor={String}
      ListEmptyComponent={<Empty tokens={tokens} zh={zh} />}
      renderItem={({ item }) => {
        const line = lines[item]!;
        const spans = highlighted.lines?.[item];
        return <View style={{ flexDirection: "row", paddingHorizontal: 8 }}>
          <Text style={{ ...style, width: (String(lines.length).length + 2) * size * 0.7, color: tokens.foregroundMuted }}>{item + 1}</Text>
          <Text selectable {...selectionColorProps()} style={{ ...style, flex: 1, color: tokens.foreground }}>
            {spans ? renderShikiLine(spans, tokens) : line.length > 1000 ? line : renderDialectLine(line, dialect, tokens)}
          </Text>
        </View>;
      }} />
  </>;
}

export function DiagramView({ text }: Props) {
  const markdown = useMemo(() => diagramMarkdown(text), [text]);
  return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
    <Markdown>{markdown}</Markdown>
  </ScrollView>;
}

const PAGE_COLUMNS = 16;

export function TableView({ text, tokens, zh, delimiter }: Props & { delimiter: "," | "\t" }) {
  const parsed = useMemo(() => parseTable(text, delimiter), [text, delimiter]);
  const [page, setPage] = useState(0);
  if (parsed.error) return <Text style={{ padding: 12, color: tokens.danger }}>
    {zh ? "字段引号不匹配，请切换到源代码查看" : "Invalid field quotes. Switch to Source to inspect the file."}
  </Text>;
  const { rows, columns } = parsed;
  if (!columns) return <Text style={{ padding: 12, color: tokens.foregroundMuted }}>{zh ? "空文件" : "Empty file"}</Text>;
  const start = Math.min(page, Math.ceil(columns / PAGE_COLUMNS) - 1) * PAGE_COLUMNS;
  const count = Math.min(PAGE_COLUMNS, columns - start);
  const { border, surface0, surface1 } = tokens.hostTheme.colors;
  return <>
    {columns > PAGE_COLUMNS && <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
      <Pressable disabled={!start} onPress={() => setPage(start / PAGE_COLUMNS - 1)}>
        <Text style={{ padding: 10, color: start ? tokens.accent : tokens.foregroundMuted }}>{zh ? "上一组" : "Previous"}</Text>
      </Pressable>
      <Text style={{ color: tokens.foreground }}>{start + 1}–{start + count} / {columns}</Text>
      <Pressable disabled={start + count === columns} onPress={() => setPage(start / PAGE_COLUMNS + 1)}>
        <Text style={{ padding: 10, color: start + count < columns ? tokens.accent : tokens.foregroundMuted }}>{zh ? "下一组" : "Next"}</Text>
      </Pressable>
    </View>}
    <ScrollView horizontal key={start} style={{ flex: 1 }} contentContainerStyle={{ alignItems: "stretch" }}>
      <FlatList<string[]> style={{ width: count * 152 }} data={rows} stickyHeaderIndices={[0]}
        keyExtractor={(_, i) => String(i)} renderItem={({ item, index }) =>
          <View style={{ flexDirection: "row", backgroundColor: index ? surface0 : surface1, borderBottomWidth: 1, borderColor: border }}>
            {Array.from({ length: count }, (_, i) =>
              <Text key={i} selectable {...selectionColorProps()} style={{ width: 152, padding: 8, borderRightWidth: 1, borderColor: border,
                fontWeight: index ? "400" : "600", color: tokens.foreground }}>{item[start + i] ?? ""}</Text>)}
          </View>} />
    </ScrollView>
  </>;
}
