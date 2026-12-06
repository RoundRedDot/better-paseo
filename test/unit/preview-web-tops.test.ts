import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
import { measureWebTops } from "../../client/ui/preview-lines";

const LINE = 18;

/**
 * One text node laid out at `columns` characters a row: each character's box
 * is on the row it wraps to, and a `\n` has none, as an empty line's often has not.
 */
function laidOut(text: string, columns: number) {
  const rows: number[] = [];
  let row = 0;
  let column = 0;
  for (const char of text) {
    if (char === "\n") {
      rows.push(Number.NaN);
      row++;
      column = 0;
      continue;
    }
    if (column === columns) {
      row++;
      column = 0;
    }
    rows.push(row);
    column++;
  }
  const node = { nodeValue: text };
  const doc = {
    createTreeWalker: () => {
      let done = false;
      return { nextNode: () => (done ? null : (done = true, node)) };
    },
    createRange: () => {
      let at = 0;
      return {
        setStart: (_node: unknown, offset: number) => { at = offset; },
        setEnd: () => {},
        getClientRects: () => Number.isNaN(rows[at]!) ? [] : [{ top: 100 + rows[at]! * LINE }],
      };
    },
  };
  return { ownerDocument: doc } as unknown as HTMLElement;
}

describe("measureWebTops", () => {
  beforeAll(() => { (globalThis as { NodeFilter?: unknown }).NodeFilter = { SHOW_TEXT: 4 }; });
  afterAll(() => { delete (globalThis as { NodeFilter?: unknown }).NodeFilter; });

  it("places a file that ends in a newline, wrapped lines and all", () => {
    // Line 1 wraps onto a second row, so line 2 starts two rows down.
    const text = "abcdefghij\nxy\n\nlast\n";
    const tops = measureWebTops(laidOut(text, 6), LINE, text.split("\n").length);
    expect(tops).toEqual([0, 2 * LINE, 3 * LINE, 4 * LINE, 5 * LINE]);
  });

  it("still places a file without a final newline", () => {
    const text = "abcdefghij\nxy";
    expect(measureWebTops(laidOut(text, 6), LINE, 2)).toEqual([0, 2 * LINE]);
  });

  it("drops a layout of other lines", () => {
    expect(measureWebTops(laidOut("a\nb\n", 6), LINE, 2)).toBeNull();
  });
});
