import { describe, expect, it } from "vitest";
import { batchRows, batchTitle, batchWords, boxButton, boxFacts, countBatch, lineId, linesToKeep, readBox } from "./adding";
import type { ProxyView, Verdict } from "./places";

const many = (n: number) => Array.from({ length: n }, (_, i) => `gate.example.com:${10000 + i}:user${i}:pw${i}`).join("\n");
const proxy = (id: string, last?: Partial<Verdict>): ProxyView => ({
  id,
  address: `198.51.100.${id}:8080`,
  addedAt: 1,
  lastUsedAt: 0,
  uses: 0,
  last: last ? { ok: true, at: 200, ...last } : undefined,
});

describe("what is in the box", () => {
  it("counts each proxy once, its logins, and the lines that are none", () => {
    const box = readBox("198.51.100.7:8080\n198.51.100.8:8080:user:pass\n198.51.100.7:8080\nhello");
    expect(box.lines).toEqual(["198.51.100.7:8080", "198.51.100.8:8080:user:pass"]);
    expect([box.logins, box.twice, box.unread.length, box.fresh]).toEqual([1, 1, 1, 2]);
    expect(boxFacts(box, 100)).toEqual(["1 with a login", "1 pasted twice, kept once"]);
  });

  it("gives a line the id the library gives it, so what is in the list already is known", () => {
    // The same numbers as hproxy-places' own test (library.rs, proxy_id).
    expect(lineId("")).toBe("ztntfp");
    expect(lineId("a:1")).toBe("1oywwh5");
    expect(lineId(" 198.51.100.7:8080 ")).toBe(lineId("198.51.100.7:8080"));
    const saved = new Set([lineId("198.51.100.7:8080")]);
    const box = readBox("198.51.100.7:8080\n198.51.100.8:8080", saved);
    expect(box.fresh).toBe(1);
    expect(boxButton(box, 100)).toBe("Add 1 proxy");
    expect(boxFacts(box, 100)).toEqual(["1 in your list already"]);
  });

  it("names the next step on the one big button", () => {
    expect(boxButton(readBox(""), 100)).toBe("Paste what I copied");
    expect(boxButton(readBox("hello"), 100)).toBe("Paste what I copied");
    expect(boxButton(readBox("198.51.100.7:8080"), 100)).toBe("Connect");
    expect(boxButton(readBox(many(1000)), 10_000)).toBe("Add 1 000 proxies");
    const three = readBox(many(3));
    expect(boxButton(readBox(many(3), new Set(three.lines.map(lineId))), 100)).toBe("Test all 3 again");
  });

  it("takes no more than the list has room for, and says so", () => {
    const box = readBox(many(5));
    expect(boxButton(box, 2)).toBe("Add 2 proxies");
    expect(boxFacts(box, 2)).toContain("Room for 2 more");
    expect(linesToKeep(box, new Set(), 2)).toHaveLength(2);
    // One in the list already takes no room.
    expect(linesToKeep(box, new Set([lineId(box.lines[4])]), 2)).toEqual([box.lines[0], box.lines[1], box.lines[4]]);
  });

  it("with a full list the button leads to the list, for one as for many", () => {
    expect(boxButton(readBox(many(5)), 0)).toBe("Make room in my list");
    expect(boxButton(readBox("198.51.100.7:8080"), 0)).toBe("Make room in my list");
    expect(boxFacts(readBox(many(5)), 0)).toContain("Your list is full: 10 000");
    // One that is in it already can still be connected.
    expect(boxButton(readBox("198.51.100.7:8080", new Set([lineId("198.51.100.7:8080")])), 0)).toBe("Connect");
  });

  it("reads ten thousand lines in a blink", () => {
    const t = performance.now();
    expect(readBox(many(10_000)).lines).toHaveLength(10_000);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("the test of what was kept", () => {
  const batch = { ids: ["1", "2", "3", "4"], at: 100 };
  const list = [
    proxy("1", { latencyMs: 90, cc: "de", at: 210 }),
    proxy("2", { latencyMs: 40, cc: "de", at: 230 }),
    proxy("3", { ok: false, says: "Not answering", tone: "bad", at: 220 }),
    proxy("4"),
    proxy("9", { latencyMs: 1, cc: "us" }),
  ];

  it("counts only its own, and only answers that came since", () => {
    const c = countBatch(batch, list);
    expect([c.n, c.works, c.fails, c.left, c.done]).toEqual([4, 2, 1, 1, false]);
    expect(c.fastest?.id).toBe("2");
    expect(c.countries).toEqual([{ cc: "de", n: 2 }]);
    expect(c.reasons).toEqual([{ why: "Not answering", n: 1 }]);
    expect([c.dead, c.waiting, c.going]).toEqual([["3"], ["4"], true]);
    expect(countBatch({ ...batch, at: 500 }, list).left).toBe(4);
  });

  it("says it in a few words from the first second to the last", () => {
    const at = (l: ProxyView[]) => countBatch(batch, l);
    expect(batchTitle(at([proxy("1"), proxy("2")]))).toBe("2 proxies added");
    expect(batchWords(at([proxy("1"), proxy("2")]))).toBe("Testing them now");
    expect(batchTitle(at(list))).toBe("2 work");
    expect(batchWords(at(list))).toBe("1 doesn't · 1 to go · in 1 country");
    // Stopped on the way: the ones left are not on their way any more.
    expect(batchWords(countBatch(batch, list, false))).toBe("1 doesn't · 1 not tested · in 1 country");
    expect(batchWords(countBatch(batch, [proxy("1"), proxy("2")], false))).toBe("Not tested yet");
    expect(batchTitle(at([proxy("1", {}), proxy("2", {})]))).toBe("All 2 work");
    expect(batchTitle(at([proxy("1", { ok: false })]))).toBe("It doesn't work right now");
    expect(batchTitle(at([proxy("1", { ok: false }), proxy("2", { ok: false })]))).toBe("None of them works right now");
  });

  it("shows the newest answers on top, then the ones that wait", () => {
    expect(batchRows(batch, list, 10).map((r) => [r.p.id, r.waits])).toEqual([
      ["2", false],
      ["3", false],
      ["1", false],
      ["4", true],
    ]);
    expect(batchRows(batch, list, 2)).toHaveLength(2);
  });
});
