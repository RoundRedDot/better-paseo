import { afterEach, describe, expect, it, vi } from "vitest";
import { cardTitle, LINK_CARD, linkCardText, onCardTitle, placeLinkCard, titleKey } from "../../client/components/link-card-model";

// Each test asks for titles in its own pane, so no cache carries over.
let serial = 0;
let pane = `pane-test-${serial}`;
afterEach(() => { pane = `pane-test-${++serial}`; });
const view = { width: 1280, height: 800 };
const card = { width: 340, height: 96 };

describe("link card placement", () => {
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
  it("splits a web address into site and path", () => {
    expect(linkCardText("https://www.linear.app/rrd/issue/RRD-1?x=1")).toEqual({ host: "linear.app", path: "/rrd/issue/RRD-1?x=1" });
    expect(linkCardText("https://github.com")).toEqual({ host: "github.com", path: "/" });
    expect(linkCardText("mailto:a@example.com")).toBeNull();
  });

  it("asks the pane's daemon once per page, and every card on that page hears the answer", async () => {
    let answer!: (title: string | null) => void;
    const lookup = vi.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
    const heard: string[] = [];
    const stop = onCardTitle((from, key) => { if (from === pane) heard.push(key); });
    expect(cardTitle(pane, "https://linear.app/a#first", lookup)).toEqual({ loading: true });
    // Another anchor on the same page: the same request, and it hears the same answer.
    expect(cardTitle(pane, "https://linear.app/a#second", lookup)).toEqual({ loading: true });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("https://linear.app/a");
    answer("  Linear  ");
    await Promise.resolve();
    expect(heard).toEqual([titleKey("https://linear.app/a#second")]);
    expect(cardTitle(pane, "https://linear.app/a#first", lookup)).toEqual({ loading: false, title: "Linear" });
    stop();
  });

  it("keeps a title called pending as a title, and keeps none when the daemon has none or fails", async () => {
    cardTitle(pane, "https://a.example.org/", async () => "pending");
    cardTitle(pane, "https://b.example.org/", async () => { throw new Error("offline"); });
    cardTitle(pane, "https://c.example.org/", async () => "   ");
    await Promise.resolve(); await Promise.resolve();
    const never = vi.fn(async () => "x");
    expect(cardTitle(pane, "https://a.example.org/", never)).toEqual({ loading: false, title: "pending" });
    expect(cardTitle(pane, "https://b.example.org/", never)).toEqual({ loading: false, title: null });
    expect(cardTitle(pane, "https://c.example.org/", never)).toEqual({ loading: false, title: null });
    expect(never).not.toHaveBeenCalled();
  });

  it("never shows one pane's title in another pane", async () => {
    const other = `${pane}-other`;
    cardTitle(pane, "https://docs.example.org/", async () => "From A");
    await Promise.resolve();
    const askB = vi.fn(async () => "From B");
    expect(cardTitle(other, "https://docs.example.org/", askB)).toEqual({ loading: true });
    expect(askB).toHaveBeenCalledTimes(1);
  });
});
