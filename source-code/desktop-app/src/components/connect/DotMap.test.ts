import { describe, expect, it } from "vitest";
import { cellOf, mainland, zoomBox } from "./DotMap";
import { GRID } from "./worldDots";

const cell = (x: number, y: number) => y * GRID.cols + x;

describe("mainland", () => {
  it("keeps the largest piece and lets an island one empty cell away stay with it", () => {
    const main = [cell(50, 10), cell(51, 10), cell(50, 11), cell(51, 11)];
    expect(mainland([...main, cell(53, 11), cell(90, 30)]).sort()).toEqual([...main, cell(53, 11)].sort());
  });

  it("never joins the two edges of the map", () => {
    expect(mainland([cell(GRID.cols - 1, 5), cell(0, 6)])).toHaveLength(1);
  });

  it("is empty for a country without a cell of its own", () => {
    expect(mainland([])).toEqual([]);
  });
});

describe("zoomBox", () => {
  it("comes as close to Paris as to Frankfurt: overseas departments do not hold it back", () => {
    const fr = zoomBox("fr", cellOf(48.86, 2.35))!;
    const de = zoomBox("de", cellOf(50.11, 8.68))!;
    expect(fr.w).toBeLessThanOrEqual(de.w * 1.2);
  });

  it("shows New York without Alaska", () => {
    expect(zoomBox("us", cellOf(40.71, -74.01))!.w).toBeLessThan(GRID.cols * 0.45);
  });
});
