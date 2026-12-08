import { collectAllPages } from "./pagination";

describe("collectAllPages", () => {
  it("collects records beyond the 500-row boundary without gaps", async () => {
    const all = Array.from({ length: 1_237 }, (_, index) => index + 1);
    const ranges: Array<[number, number]> = [];

    const result = await collectAllPages(async (from, to) => {
      ranges.push([from, to]);
      return all.slice(from, to + 1);
    });

    expect(result).toEqual(all);
    expect(result).toHaveLength(1_237);
    expect(ranges).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  });

  it("stops without making an unnecessary request for an exact page multiple", async () => {
    const all = Array.from({ length: 1_000 }, (_, index) => index);
    const ranges: Array<[number, number]> = [];

    const result = await collectAllPages(async (from, to) => {
      ranges.push([from, to]);
      return all.slice(from, to + 1);
    });

    expect(result).toEqual(all);
    expect(ranges).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  });

  it("rejects invalid page sizes", async () => {
    await expect(collectAllPages(async () => [], 0)).rejects.toThrow();
    await expect(collectAllPages(async () => [], 1.5)).rejects.toThrow();
  });

  it("propagates page retrieval errors instead of returning partial history", async () => {
    await expect(collectAllPages(async (from) => {
      if (from > 0) throw new Error("Falha ao consultar a página seguinte.");
      return Array.from({ length: 500 }, (_, index) => index);
    })).rejects.toThrow("Falha ao consultar a página seguinte.");
  });
});
