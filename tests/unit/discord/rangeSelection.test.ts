import { describe, expect, it } from "bun:test";
import { resolveRangeSelection } from "@/utils/discord/interactions/panelController";

describe("resolveRangeSelection", () => {
  it.each([
    { count: 0, requested: 0, rangeIndex: 0, rangeCount: 1, visible: [] },
    { count: 1, requested: 0, rangeIndex: 0, rangeCount: 1, visible: [1] },
    { count: 6, requested: -5, rangeIndex: 0, rangeCount: 2, visible: [1, 2, 3] },
    { count: 6, requested: 1, rangeIndex: 1, rangeCount: 2, visible: [4, 5, 6] },
    { count: 7, requested: 2, rangeIndex: 2, rangeCount: 3, visible: [7] },
    { count: 8, requested: 99, rangeIndex: 2, rangeCount: 3, visible: [7, 8] },
  ])("selects page $requested from $count records", ({ count, requested, rangeIndex, rangeCount, visible }) => {
    const items = Array.from({ length: count }, (_, i) => i + 1);
    expect(resolveRangeSelection(items, requested, 3)).toEqual({
      rangeIndex,
      rangeCount,
      totalCount: count,
      visibleItems: [...visible],
    });
  });

  it("defaults to ten records per moderation page", () => {
    const items = Array.from({ length: 11 }, (_, i) => i + 1);
    expect(resolveRangeSelection(items, 1).visibleItems).toEqual([11]);
  });

  it("clamps the former last page after deletions, down to an empty collection", () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    const last = resolveRangeSelection(items, 2, 3);
    expect(last.visibleItems).toEqual([7]);
    for (const [count, index, visible] of [
      [6, 1, [4, 5, 6]],
      [2, 0, [1, 2]],
      [0, 0, []],
    ] as const) {
      const result = resolveRangeSelection(items.slice(0, count), last.rangeIndex, 3);
      expect(result.rangeIndex).toBe(index);
      expect(result.rangeCount).toBe(index + 1);
      expect(result.visibleItems).toEqual([...visible]);
    }
  });

  it("keeps the requested page when new records create another page", () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    for (const [page, count] of [
      [0, 2],
      [1, 5],
    ] as const) {
      const before = resolveRangeSelection(items.slice(0, count), page, 3);
      const after = resolveRangeSelection(items.slice(0, count + 2), page, 3);
      expect(before.rangeCount).toBe(page + 1);
      expect(after.rangeCount).toBe(page + 2);
      expect(after.rangeIndex).toBe(page);
      expect(after.visibleItems).toEqual([...before.visibleItems, count + 1]);
    }
  });
});
