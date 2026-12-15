import { afterEach, describe, expect, it, vi } from "vitest";
import { shortenHome } from "../../client/paths/format-path";
import { fileOpenMark } from "../../client/components/marks";
import { fileOpenTip, cardTitle, forgetPaneTitles, LINK_CARD, fileLinkCardTarget, fileLinkCardText, linkCardText, linkFragmentIndex, onCardTitle, placeLinkCard, titleKey } from "../../client/components/link-card-model";

// Each test asks for titles in its own pane, so no cache carries over.
let serial = 0;
let pane = `pane-test-${serial}`;
afterEach(() => { pane = `pane-test-${++serial}`; });
const view = { width: 1280, height: 800 };
const card = { width: 340, height: 96 };

it("uses the settings icon and localized name for the file opener", () => {
  expect(fileOpenMark("system")).toBe("editor:system-file");
  expect(fileOpenTip("system", true)).toBe("用系统应用打开");
  expect(fileOpenMark("vscode")).toBe("editor:vscode");
  expect(fileOpenTip("vscode", true)).toBe("用 VS Code 打开");
  expect(fileOpenTip("vscode", false)).toBe("Open with VS Code");
});

describe("link card placement", () => {
  it("anchors to the hovered fragment of a wrapped link and the first for keyboard focus", () => {
    const lines = [
      { left: 850, right: 910, top: 400, bottom: 420 },
      { left: 30, right: 150, top: 426, bottom: 446 },
    ];
    expect(linkFragmentIndex(lines, { clientX: 870, clientY: 410 })).toBe(0);
    expect(linkFragmentIndex(lines, { clientX: 60, clientY: 430 })).toBe(1);
    expect(linkFragmentIndex(lines)).toBe(0);
    expect(linkFragmentIndex(lines, { clientX: 60, clientY: 415 }, 1)).toBe(1);
  });

  it("sits under the link, lined up a little left of it", () => {
    expect(placeLinkCard({ left: 300, top: 400, right: 420, bottom: 424 }, card, view))
      .toEqual({ left: 300 - LINK_CARD.lead, top: 424 + LINK_CARD.gap, above: false });
  });

  it("goes over the link when it would run off the bottom", () => {
    const spot = placeLinkCard({ left: 300, top: 740, right: 420, bottom: 764 }, card, view);
    expect(spot).toEqual({ left: 288, top: 740 - LINK_CARD.gap - card.height, above: true });
  });

  it("stays inside the window's margins", () => {
    expect(placeLinkCard({ left: 1200, top: 100, right: 1260, bottom: 124 }, card, view).left).toBe(1280 - 8 - 340);
    expect(placeLinkCard({ left: 4, top: 100, right: 60, bottom: 124 }, card, view).left).toBe(8);
    expect(placeLinkCard({ left: 10, top: 10, right: 60, bottom: 34 }, card, { width: 300, height: 120 }).left).toBe(8);
  });
});

describe("link card text and titles", () => {
  it("keeps filesystem characters and the parent root intact", () => {
    expect(fileLinkCardText("file:/app #1.apk")).toEqual({
      name: "app #1.apk", directory: "/", path: "/app #1.apk",
    });
    expect(fileLinkCardText("file:C:/app.apk")).toEqual({
      name: "app.apk", directory: "C:/", path: "C:/app.apk",
    });
    expect(fileLinkCardTarget("~/build/app.apk", "/home/alice")).toBe("file:/home/alice/build/app.apk");
    expect(fileLinkCardTarget("build/app.apk")).toBeNull();
    expect(fileLinkCardText("https://example.com/app.apk")).toBeNull();
  });

  it("abbreviates the daemon home at a directory boundary for display", () => {
    const home = "/home/alice";
    expect(shortenHome("/home/alice/docs/page.html", home)).toBe("~/docs/page.html");
    expect(shortenHome("/home/alice-other/docs/page.html", home)).toBe("/home/alice-other/docs/page.html");
  });

  it("splits a web address into site and path", () => {
    expect(linkCardText("https://www.linear.app/rrd/issue/RRD-1?x=1")).toEqual({ host: "linear.app", path: "/rrd/issue/RRD-1?x=1" });
    expect(linkCardText("https://github.com")).toEqual({ host: "github.com", path: "/" });
    expect(linkCardText("mailto:a@example.com")).toBeNull();
  });

  it("asks the pane's daemon once per page, and every card on that page hears the answer", async () => {
    let answer!: (value: { title: string | null; retry: boolean }) => void;
    const lookup = vi.fn(() => new Promise<{ title: string | null; retry: boolean }>((resolve) => { answer = resolve; }));
    const heard: string[] = [];
    const stop = onCardTitle((from, key) => { if (from === pane) heard.push(key); });
    expect(cardTitle(pane, "https://linear.app/a#first", lookup)).toEqual({ loading: true });
    // Another anchor on the same page: the same request, and it hears the same answer.
    expect(cardTitle(pane, "https://linear.app/a#second", lookup)).toEqual({ loading: true });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("https://linear.app/a");
    answer({ title: "  Linear  ", retry: false });
    await Promise.resolve();
    expect(heard).toEqual([titleKey("https://linear.app/a#second")]);
    expect(cardTitle(pane, "https://linear.app/a#first", lookup)).toEqual({ loading: false, title: "Linear" });
    stop();
  });

  it("keeps a title called pending as a title, and keeps none when the daemon has none or fails", async () => {
    cardTitle(pane, "https://a.example.org/", async () => ({ title: "pending", retry: false }));
    cardTitle(pane, "https://c.example.org/", async () => ({ title: "   ", retry: false }));
    await Promise.resolve(); await Promise.resolve();
    const never = vi.fn(async () => ({ title: "x", retry: false }));
    expect(cardTitle(pane, "https://a.example.org/", never)).toEqual({ loading: false, title: "pending" });
    expect(cardTitle(pane, "https://c.example.org/", never)).toEqual({ loading: false, title: null });
    expect(never).not.toHaveBeenCalled();
  });

  it("asks again next time when the daemon had no answer, or the request failed", async () => {
    cardTitle(pane, "https://busy.example.org/", async () => ({ title: null, retry: true }));
    cardTitle(pane, "https://offline.example.org/", async () => { throw new Error("offline"); });
    await Promise.resolve(); await Promise.resolve();
    const again = vi.fn(async () => ({ title: "Back", retry: false }));
    expect(cardTitle(pane, "https://busy.example.org/", again)).toEqual({ loading: true });
    expect(cardTitle(pane, "https://offline.example.org/", again)).toEqual({ loading: true });
    expect(again).toHaveBeenCalledTimes(2);
  });

  it("drops an answer for a pane forgotten meanwhile", async () => {
    let answer!: (value: { title: string | null; retry: boolean }) => void;
    cardTitle(pane, "https://late.example.org/", () => new Promise((resolve) => { answer = resolve; }));
    forgetPaneTitles(pane);
    answer({ title: "Late", retry: false });
    await Promise.resolve();
    const fresh = vi.fn(async () => ({ title: "Fresh", retry: false }));
    expect(cardTitle(pane, "https://late.example.org/", fresh)).toEqual({ loading: true });
  });

  it("never shows one pane's title in another pane", async () => {
    const other = `${pane}-other`;
    cardTitle(pane, "https://docs.example.org/", async () => ({ title: "From A", retry: false }));
    await Promise.resolve();
    const askB = vi.fn(async () => ({ title: "From B", retry: false }));
    expect(cardTitle(other, "https://docs.example.org/", askB)).toEqual({ loading: true });
    expect(askB).toHaveBeenCalledTimes(1);
  });
});

describe("titles expire like the daemon's", () => {
  it("asks again after ten minutes for none and an hour for a title", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const pane = "pane-ttl";
    const none = vi.fn(async () => ({ title: null, retry: false }));
    const some = vi.fn(async () => ({ title: "Title", retry: false }));
    cardTitle(pane, "https://none.example.org/", none);
    cardTitle(pane, "https://some.example.org/", some);
    await Promise.resolve(); await Promise.resolve();
    now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 1);
    expect(cardTitle(pane, "https://none.example.org/", none)).toEqual({ loading: true });
    expect(cardTitle(pane, "https://some.example.org/", some)).toEqual({ loading: false, title: "Title" });
    now.mockReturnValue(1_000_000 + 60 * 60 * 1000 + 1);
    expect(cardTitle(pane, "https://some.example.org/", some)).toEqual({ loading: true });
    expect(none).toHaveBeenCalledTimes(2);
    expect(some).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });
});

describe("titles keep no longer than the daemon says", () => {
  it("expires a title when the daemon's own copy does", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    const pane = "pane-maxage";
    const ask = vi.fn(async () => ({ title: null, retry: false, maxAgeMs: 60 * 1000 }));
    cardTitle(pane, "https://late.example.org/", ask);
    await Promise.resolve(); await Promise.resolve();
    now.mockReturnValue(2_000_000 + 61 * 1000);
    expect(cardTitle(pane, "https://late.example.org/", ask)).toEqual({ loading: true });
    expect(ask).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });
});

describe("a daemon's age counts from the request", () => {
  it("does not stretch an answer by the time the reply took", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(3_000_000);
    const pane = "pane-trip";
    let answer!: (value: { title: string | null; retry: boolean; maxAgeMs?: number }) => void;
    const ask = vi.fn(() => new Promise<{ title: string | null; retry: boolean; maxAgeMs?: number }>((resolve) => { answer = resolve; }));
    cardTitle(pane, "https://trip.example.org/", ask);
    // The reply arrives 3 s after the request, saying 1 s was left.
    now.mockReturnValue(3_003_000);
    answer({ title: "Old", retry: false, maxAgeMs: 1000 });
    await Promise.resolve(); await Promise.resolve();
    expect(cardTitle(pane, "https://trip.example.org/", ask)).toEqual({ loading: true });
    now.mockRestore();
  });
});
