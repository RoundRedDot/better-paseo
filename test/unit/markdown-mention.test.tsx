import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));
const copyText = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText,
  useToast: () => ({ show() {}, error() {} }),
}));
const remote = vi.hoisted(() => ({
  supported: true,
  avatar: vi.fn(async (host: string, _input: { openId: string }) => "data:image/png;base64," + host),
  profile: vi.fn(async (host: string, _input: { openId: string }) => ({ name: host, department: "Team", jobTitle: "" })),
}));
const profile = vi.hoisted(() => vi.fn(async (): Promise<{
  name: string;
  department: string;
  jobTitle: string;
  alias?: string;
  email?: string;
  location?: string;
  resigned?: boolean;
} | null> => null));
const openLink = vi.hoisted(() => vi.fn());
vi.mock("../../client/components/open-link", () => ({ openLink }));
const avatar = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null));
vi.mock("@getpaseo/plugin/client", () => ({
  useHostRpc: (rpc: { name: string }) => remote.supported
    ? (rpc.name === "mention.avatar" ? remote.avatar : remote.profile) : undefined,
  useSettings: () => ({ data: undefined }),
  useRpc: (rpc: { name: string }) => rpc.name === "mention.avatar" ? avatar : rpc.name === "mention.profile" ? profile : async () => null,
  usePaseo: () => null,
}));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { buildStyles, variantMetrics } = await import("../../client/components/markdown/render/styles");
const { PathContext } = await import("../../client/ui/path-context");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { lexBlock } = await import("../../client/components/markdown/lex");
const { createBlockCache, splitBlocks } = await import("../../client/components/markdown/blocks");
const { blockSelectionText } = await import("../../client/components/markdown/render/block-selection");
const { inlineText } = await import("../../client/components/markdown/render/inline-text");
const { nativeParagraphs, nativeProseSource } = await import("../../client/components/markdown/render/native-prose-source");
const { renderMarkdownDom } = await import("../../client/components/markdown/render/dom");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => {
  os.__rnMockOS = undefined;
  remote.supported = true;
});

const colors = {
  surface0: "#ffffff",
  surface1: "#f6f6f7",
  surface2: "#ececee",
  border: "#e2e2e6",
  foreground: "#1b1b1f",
  foregroundMuted: "#888891",
  accent: "#3b6fe0",
  accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b",
  statusWarning: "#a36a00",
  statusDanger: "#d23c3c",
};

function flattenText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object" && "children" in node) {
    return flattenText((node as { children?: unknown[] }).children);
  }
  return "";
}

describe("Feishu <at> mentions", () => {
  it("parses user_id, id, open_id, all, empty-body and self-closing forms", () => {
    const cases: Array<[string, string]> = [
      ['<at user_id="ou_test_001">Alice</at>', "@Alice"],
      ["<at id='ou_test_002'>Bob</at>", "@Bob"],
      ['<at open_id="ou_test_003">@Carol</at>', "@Carol"],
      ['<at user_id="all">所有人</at>', "@所有人"],
      ['<at user_id="all"></at>', "@所有人"],
      ['<at user_id="all"/>', "@所有人"],
      ['<at user_id="ou_test_004"></at>', "@ou_test_004"],
      ['<at user_id="ou_test_005" />', "@ou_test_005"],
      ['<at user_id=ou_test_006>Dave</at>', "@Dave"],
      ['<at class="x" user_id="ou_test_007">Eve</at>', "@Eve"],
      ["<at user_id=\u201cou_test_008\u201d>Frank</at>", "@Frank"],
      ["<at id=\u2018ou_test_009\u2019>Grace</at>", "@Grace"],
    ];
    for (const [source, expected] of cases) {
      const tokens = lexBlock(source);
      expect(tokens[0]?.type).toBe("paragraph");
      expect(blockSelectionText(tokens)).toBe(expected);
      expect(inlineText((tokens[0] as { tokens?: never[] }).tokens)).toBe(expected);
    }
  });

  it("leaves code spans, fenced code, and non-mention tags untouched", () => {
    const inlineCode = lexBlock('`<at user_id="ou_test_001">Alice</at>`');
    expect(blockSelectionText(inlineCode)).toBe('<at user_id="ou_test_001">Alice</at>');

    const fenced = lexBlock('```xml\n<at user_id="ou_test_001">Alice</at>\n```');
    expect(fenced[0]?.type).toBe("code");
    expect(blockSelectionText(fenced)).toBe('<at user_id="ou_test_001">Alice</at>');

    const unknownAttr = lexBlock('<at foo="bar">Alice</at>');
    expect(blockSelectionText(unknownAttr)).toBe('<at foo="bar">Alice</at>');

    const unclosed = lexBlock('<at user_id="ou_test_001">Alice');
    expect(blockSelectionText(unclosed)).toBe('<at user_id="ou_test_001">Alice');

    const unclosedCurly = lexBlock("<at user_id=\u201cou_test_001>Alice</at>");
    expect(blockSelectionText(unclosedCurly)).toBe("<at user_id=\u201cou_test_001>Alice</at>");
  });

  it("flows a mention naturally with the next line on soft or hard break", () => {
    const soft = lexBlock('<at user_id="ou_test_001">Alice</at>\nOnline catalog updated.');
    expect(blockSelectionText(soft)).toBe("@Alice Online catalog updated.");

    const hard = lexBlock('<at user_id="ou_test_001">Alice</at>  \nOnline catalog updated.');
    expect(blockSelectionText(hard)).toBe("@Alice Online catalog updated.");

    const multi = lexBlock('<at user_id="ou_test_001">Alice</at> <at user_id="all">所有人</at>  \nPlease check.');
    expect(blockSelectionText(multi)).toBe("@Alice @所有人 Please check.");

    const selfClosingFollow = lexBlock('<at user_id="all"/>\nPlease check.');
    expect(blockSelectionText(selfClosingFollow)).toBe("@所有人 Please check.");
  });

  it("keeps incremental splitBlocks identical to a full split across mention prefixes", () => {
    const sample = [
      "Header paragraph.",
      "",
      '<at user_id="ou_test_001">Alice</at>',
      "Follow-up line with `sub-student-plus`.",
      "",
      '<at user_id="all"/>',
      "Second line after self-closing tag.",
      "",
      '<at user_id="ou_test_002">',
      "Bob",
      "</at>",
      "- bullet item",
      "",
      'Inline <at open_id="ou_test_003">Carol</at> mention.',
    ].join("\n");
    const cache = createBlockCache();
    for (let i = 1; i <= sample.length; i += 1) {
      const prefix = sample.slice(0, i);
      const incremental = splitBlocks(prefix, cache);
      const full = splitBlocks(prefix);
      expect(incremental).toEqual(full);
    }
    expect(splitBlocks(sample).join("")).toBe(sample);
  });

  it("routes avatar and open card to the selected host and clears both on a host switch", async () => {
    os.__rnMockOS = "ios";
    const tokens = buildThemeTokens(colors);
    const view = (host: string) => (
      <PathContext.Provider value={{ roots: [], mode: "relative", foreign: true, remoteHostId: host }}>
        <MarkdownView text={'<at id="ou_test">Alice</at>'} tokens={tokens} variant="document" />
      </PathContext.Provider>
    );
    avatar.mockClear();
    profile.mockClear();
    remote.avatar.mockClear();
    remote.profile.mockClear();
    let tree!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { tree = TestRenderer.create(view("host-a")); });
    for (const host of ["host-a", "host-b"]) {
      if (host === "host-b") await act(async () => tree.update(view(host)));
      expect(remote.avatar).toHaveBeenLastCalledWith(host, { openId: "ou_test" });
      expect(tree.root.findAll(n => typeof n.type === "string" && n.props.source?.uri).map(n => n.props.source.uri))
        .toEqual(["data:image/png;base64," + host]);
      expect(flattenText(tree.toJSON())).toBe("Alice");
      await act(async () => tree.root.find(n => typeof n.type === "string" && n.props.selectable && n.props.onPress).props.onPress());
      expect(remote.profile).toHaveBeenLastCalledWith(host, { openId: "ou_test" });
      expect(flattenText(tree.toJSON())).toContain(host + "Team");
    }
    expect(avatar).not.toHaveBeenCalled();
    expect(profile).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
  });

  it("leaves foreign mentions as text without a host RPC and never asks the local bridge", async () => {
    remote.supported = false;
    avatar.mockClear();
    let tree!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      tree = TestRenderer.create(
        <PathContext.Provider value={{ roots: [], mode: "relative", foreign: true, remoteHostId: "host-a" }}>
          <MarkdownView text={'<at id="ou_test">Alice</at>'} tokens={buildThemeTokens(colors)} variant="document" />
        </PathContext.Provider>,
      );
    });
    expect(avatar).not.toHaveBeenCalled();
    expect(flattenText(tree.toJSON())).toBe("@Alice");
    await act(async () => tree.unmount());
  });

  it("fetches on tap, opens the sender chat, and keeps a minimal card without contacts", async () => {
    for (const platform of ["ios", "android"] as const) {
      os.__rnMockOS = platform;
      avatar.mockResolvedValueOnce("data:image/png;base64,AQ==");
      profile.mockClear().mockResolvedValueOnce({ name: "Alice", department: "Studio", jobTitle: "Artist" });
      const tokens = buildThemeTokens(colors, undefined, { platform });
      let renderer!: ReturnType<typeof TestRenderer.create>;
      await act(async () => {
        renderer = TestRenderer.create(<MarkdownView text={'<at id="ou_test">A</at>'} tokens={tokens} variant="document" />);
      });
      const press = () => renderer.root.findAll(n => typeof n.type === "string" && n.props.selectable && n.props.onPress)[0]!.props.onPress();
      expect(profile).not.toHaveBeenCalled();
      await act(async () => press());
      expect(profile).toHaveBeenCalledExactlyOnceWith({ openId: "ou_test" });
      const modal = renderer.root.find(n => String(n.type) === "Modal");
      for (let parent = modal.parent; parent; parent = parent.parent) {
        expect(parent.type).not.toBe("Text");
      }
      expect(renderer.root.findAll(n => typeof n.type === "string" && n.props.testID === "toolbar-details-frame")).toHaveLength(1);
      expect(renderer.root.findAll(n => typeof n.type === "string" && n.props.source?.uri).map(n => n.props.style.width)).toEqual([16, 40]);
      expect(flattenText(renderer.toJSON())).toContain("AliceStudio · Artist");
      await act(async () => renderer.root.findAll(n => String(n.type) === "Pressable" && n.props.accessibilityLabel)[0]!.props.onPress());
      expect(openLink).toHaveBeenCalledWith("https://applink.feishu.cn/client/chat/open?openId=ou_test");
      expect(flattenText(renderer.toJSON())).toBe("A");
      await act(async () => press());
      expect(flattenText(renderer.toJSON())).not.toContain("Studio");
      await act(async () => renderer.root.findAll(n => String(n.type) === "Modal")[0]!.props.onRequestClose());
      expect(flattenText(renderer.toJSON())).toBe("A");
      await act(async () => renderer.unmount());
    }
  });

  it("renders alias, email, location, resigned badge, and copies email on tap", async () => {
    os.__rnMockOS = "ios";
    avatar.mockResolvedValueOnce("data:image/png;base64,AQ==");
    copyText.mockClear();
    profile.mockClear().mockResolvedValueOnce({
      name: "Alice",
      alias: "Ally",
      department: "Hardware",
      jobTitle: "Engineer",
      email: "alice@acme.example",
      location: "Shenzhen · 12F",
      resigned: true,
    });
    const tokens = buildThemeTokens(colors, undefined, { platform: "ios" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={'<at id="ou_test">Alice</at>'} tokens={tokens} variant="document" />);
    });
    await act(async () => {
      renderer.root.findAll(n => typeof n.type === "string" && n.props.selectable && n.props.onPress)[0]!.props.onPress();
    });
    const text = flattenText(renderer.toJSON());
    expect(text).toContain("Alice");
    expect(text).toContain("Ally");
    expect(text).toContain("Hardware · Engineer");
    expect(text).toContain("alice@acme.example");
    expect(text).toContain("Shenzhen · 12F");
    const copyButtons = renderer.root.findAll(n => String(n.type) === "Pressable" && n.props.accessibilityRole === "button" && n.props.accessibilityLabel);
    expect(copyButtons.length).toBeGreaterThanOrEqual(2);
    await act(async () => { copyButtons[0]!.props.onPress(); });
    expect(copyText).toHaveBeenCalledWith("alice@acme.example");
    await act(async () => renderer.unmount());
  });

  it("strips curly quotes from user_id so avatars still load", async () => {
    os.__rnMockOS = "web";
    avatar.mockClear().mockResolvedValueOnce("data:image/png;base64,AQ==").mockResolvedValueOnce("data:image/png;base64,Ag==");
    const tokens = buildThemeTokens(colors, undefined, { platform: "web" });
    const source = "<at user_id=\u201cou_test_101\u201d>Alice</at> <at id=\u2018ou_test_102\u2019>Bob</at>";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />);
    });
    expect(avatar).toHaveBeenNthCalledWith(1, { openId: "ou_test_101" });
    expect(avatar).toHaveBeenNthCalledWith(2, { openId: "ou_test_102" });
    const images = renderer.root.findAll((node) => node.props.source?.uri && typeof node.type === "string");
    expect(images).toHaveLength(2);
    expect(flattenText(renderer.toJSON())).toBe("Alice Bob");
    await act(async () => renderer.unmount());
  });

  it("loads only sender avatars and preserves the label on image failure", async () => {
    for (const platform of ["web", "ios", "android"] as const) {
      os.__rnMockOS = platform;
      avatar.mockClear().mockResolvedValueOnce("data:image/png;base64,AQ==");
      const tokens = buildThemeTokens(colors, undefined, { platform });
      const source = '<at user_id="ou_test_999">Alice</at> <at id="all">All</at>';
      let renderer!: ReturnType<typeof TestRenderer.create>;
      await act(async () => {
        renderer = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />);
      });
      expect(avatar).toHaveBeenCalledExactlyOnceWith({ openId: "ou_test_999" });
      const images = () => renderer.root.findAll((node) => node.props.source?.uri && typeof node.type === "string");
      expect(images()).toHaveLength(1);
      const mentionStyle = () => {
        const span = renderer.root.findAll((node) => typeof node.type === "string" &&
          node.props.selectable && node.children.some((child) => child === "Alice" || child === "@Alice"))[0]!;
        return Object.assign({}, ...[span.props.style].flat(Infinity));
      };
      const metrics = variantMetrics("document", tokens.typography.content.size);
      expect(mentionStyle().color).toBe(buildStyles(tokens, "document", metrics).paragraph.color);
      if (platform === "web") {
        expect(mentionStyle()).toMatchObject({ backgroundColor: "transparent", borderRadius: 0 });
        expect(images()[0]!.props.style.top).toBeLessThan(0);
      }
      expect(flattenText(renderer.toJSON())).toBe("Alice @All");
      expect(blockSelectionText(lexBlock(source))).toBe("@Alice @All");
      await act(async () => images()[0]!.props.onError());
      expect(images()).toHaveLength(0);
      expect(mentionStyle().color).toBe(tokens.link);
      if (platform === "web") {
        expect(mentionStyle().backgroundColor).not.toBe("transparent");
        expect(mentionStyle().borderRadius).toBeGreaterThan(0);
      }
      expect(flattenText(renderer.toJSON())).toContain("@Alice @All");
      await act(async () => renderer.unmount());
    }
  });

  it("renders a styled mention pill on web without exposing user_id", async () => {
    os.__rnMockOS = "web";
    const tokens = buildThemeTokens(colors, undefined, { platform: "web" });
    const source = 'First line.\n\n<at user_id="ou_test_999">Alice</at>  \nCatalog updated.';
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />);
    });
    const tree = renderer.toJSON();
    const visible = flattenText(tree);
    expect(visible).toContain("@Alice");
    expect(visible).toContain("Catalog updated.");
    expect(visible).not.toContain("ou_test_999");
    expect(visible).not.toContain("<at");

    const mentionNode = renderer.root.findAll(
      (node) => typeof node.props.children === "string" && node.props.children === "@Alice",
    )[0];
    expect(mentionNode).toBeDefined();
    const styles = Array.isArray(mentionNode!.props.style) ? mentionNode!.props.style : [mentionNode!.props.style];
    const merged = Object.assign({}, ...styles.filter(Boolean));
    expect(merged.color).toBe(tokens.link);
    expect(merged.backgroundColor).toBeTruthy();
    expect(merged.borderRadius).toBeGreaterThan(0);
    expect(merged.paddingHorizontal).toBeGreaterThan(0);
    await act(async () => { renderer.unmount(); });
  });

  it("renders colored mention spans on iOS and Android (bypassing iOS native prose)", async () => {
    for (const platform of ["ios", "android"] as const) {
      os.__rnMockOS = platform;
      const tokens = buildThemeTokens(colors, undefined, { platform });
      const source = 'Hello <at user_id="ou_test_123">Alice</at> world';
      const parsed = lexBlock(source);
      expect(nativeParagraphs(parsed)).toBe(false);
      expect(nativeProseSource((parsed[0] as { tokens?: never[] }).tokens ?? []).markdown).toContain("@Alice");

      let renderer!: ReturnType<typeof TestRenderer.create>;
      await act(async () => {
        renderer = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />);
      });
      const visible = flattenText(renderer.toJSON());
      expect(visible).toBe("Hello @Alice world");
      const mentionNode = renderer.root.findAll(
        (node) => typeof node.props.children === "string" && node.props.children === "@Alice",
      )[0];
      expect(mentionNode).toBeDefined();
      const styles = Array.isArray(mentionNode!.props.style) ? mentionNode!.props.style : [mentionNode!.props.style];
      const merged = Object.assign({}, ...styles.filter(Boolean));
      expect(merged.color).toBe(tokens.link);
      expect(merged.backgroundColor).toBeUndefined();
      await act(async () => { renderer.unmount(); });
    }
  });

  it("renders mention chips in DOM markdown output for selection translation", () => {
    interface FakeNode {
      tag: string;
      className: string;
      style: Record<string, string>;
      children: Array<string | FakeNode>;
      appendChild<T extends string | FakeNode>(child: T): T;
      setAttribute(): void;
      addEventListener(): void;
    }
    const readText = (node: FakeNode): string =>
      node.children.map((child) => (typeof child === "string" ? child : readText(child))).join("");
    const nodes: FakeNode[] = [];
    const makeEl = (tag: string): FakeNode => ({
      tag,
      className: "",
      style: {},
      children: [],
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      setAttribute() {},
      addEventListener() {},
    });
    const root = Object.assign(makeEl("div"), {
      ownerDocument: {
        createElement: (tag: string) => {
          const el = makeEl(tag);
          nodes.push(el);
          return el;
        },
        createTextNode: (value: string) => value,
      },
    });
    renderMarkdownDom(root as unknown as HTMLElement, '<at user_id="ou_test_123">Alice</at>  \nDone.');
    const mentionSpan = nodes.find((n) => n.tag === "span" && n.className === "mention");
    expect(mentionSpan && readText(mentionSpan)).toBe("@Alice");
    expect(readText(root)).toBe("@Alice Done.");
  });
});
