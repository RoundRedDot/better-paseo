import { afterEach, describe, expect, it, vi } from "vitest";
import { cardTitle, LINK_CARD, linkCardText, placeLinkCard, resetCardTitles } from "../../client/components/link-card-model";

afterEach(() => resetCardTitles());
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

  it("asks the daemon once per address and tells the card when it answers", async () => {
    let answer!: (title: string | null) => void;
    const lookup = vi.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
    const done = vi.fn();
    expect(cardTitle("https://linear.app/a#top", lookup, done)).toBe("pending");
    expect(cardTitle("https://linear.app/a", lookup, done)).toBe("pending");
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("https://linear.app/a");
    answer("  Linear  ");
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
    expect(cardTitle("https://linear.app/a", lookup, done)).toBe("Linear");
  });

  it("keeps no title when the daemon has none or fails", async () => {
    cardTitle("https://a.example.org/", async () => null, () => {});
    cardTitle("https://b.example.org/", async () => { throw new Error("offline"); }, () => {});
    cardTitle("https://c.example.org/", async () => "   ", () => {});
    await Promise.resolve(); await Promise.resolve();
    const never = vi.fn(async () => "x");
    for (const url of ["https://a.example.org/", "https://b.example.org/", "https://c.example.org/"]) expect(cardTitle(url, never, () => {})).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });
});
