import { describe, expect, it } from "vitest";
import { curves, smoothLine, type Point } from "./smoothLine";

const points = (ys: number[]): Point[] => ys.map((y, i) => [i * 10, y]);

describe("smoothLine", () => {
  it("never leaves the band between two neighbours, so a chart shows no speed that was not there", () => {
    const p = points([144, 144, 144, 40, 44, 144, 90, 91, 20, 144]);
    curves(p).forEach((c, i) => {
      const lo = Math.min(p[i][1], c.to[1]) - 1e-9;
      const hi = Math.max(p[i][1], c.to[1]) + 1e-9;
      for (const y of [c.c1[1], c.c2[1]]) {
        expect(y).toBeGreaterThanOrEqual(lo);
        expect(y).toBeLessThanOrEqual(hi);
      }
    });
  });

  it("stays flat on a flat line", () => {
    expect(smoothLine(points([144, 144, 144]))).toBe("M0.0,144.0 C3.3,144.0 6.7,144.0 10.0,144.0 C13.3,144.0 16.7,144.0 20.0,144.0");
  });

  it("draws nothing for no points and a start for one", () => {
    expect(smoothLine([])).toBe("");
    expect(smoothLine([[0, 5]])).toBe("M0.0,5.0");
  });
});
