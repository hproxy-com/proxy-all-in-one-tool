import { describe, expect, it } from "vitest";
import { knownPlace,
  changePlaces,
  nextWorking,
  cleanDate,
  dayWords,
  daysLeft,
  expiryOf,
  firstPlace,
  firstWorking,
  freeGroupName,
  lastCheckWords,
  quickPlaces,
  samePlace,
  tabOf,
  type ChangePlace,
  type GroupView,
  type ProxyView,
  nextGroupName,
} from "./places";

describe("what a saved proxy's row says about its last check", () => {
  it("says nothing extra when it was working", () => {
    expect(lastCheckWords({ ok: true, tone: "good", says: "Working · 90 ms", at: 1 })).toBeNull();
    expect(lastCheckWords(undefined)).toBeNull();
  });

  it("names why a proxy that answered is still no use", () => {
    expect(lastCheckWords({ ok: false, tone: "bad", says: "Can't open https sites", at: 1 })).toEqual({
      text: "Can't open https sites",
      tone: "danger",
    });
  });

  it("keeps the old words for checks saved before the verdict existed", () => {
    expect(lastCheckWords({ ok: false, at: 1 })).toEqual({ text: "Not answering", tone: "danger" });
    expect(lastCheckWords({ ok: true, at: 1 })).toBeNull();
  });

  it("warns about a proxy that works with a catch", () => {
    expect(lastCheckWords({ ok: true, tone: "warn", says: "Slow · 2300 ms", at: 1 })).toEqual({ text: "Slow · 2300 ms", tone: "warn" });
    expect(lastCheckWords({ ok: true, tone: "bad", says: "Reads your HTTPS", at: 1 })).toEqual({ text: "Reads your HTTPS", tone: "danger" });
  });
});

const proxy = (id: string, addedAt: number, uses: number, lastUsedAt: number): ProxyView => ({ id, address: `${id}:1`, addedAt, uses, lastUsedAt });
const group = (name: string, uses = 0, lastUsedAt = 0): GroupView => ({
  id: name,
  name,
  size: 1,
  rule: "every_connection",
  addedAt: 0,
  uses,
  lastUsedAt,
  summary: { shared: {}, sessions: 0 },
});

describe("quickPlaces", () => {
  it("puts the places used last first, then proxies not used yet, newest added first", () => {
    const proxies = [proxy("a", 10, 2, 100), proxy("b", 50, 0, 0), proxy("c", 20, 1, 300), proxy("d", 60, 0, 0)];
    const groups = [group("L", 1, 200), group("unused")];
    const got = quickPlaces(proxies, groups, 10).map((q) => (q.kind === "proxy" ? q.proxy.id : q.group.id));
    expect(got).toEqual(["c", "L", "a", "d", "b"]);
  });

  it("stops at the number asked for", () => {
    const proxies = [proxy("a", 1, 0, 0), proxy("b", 2, 0, 0), proxy("c", 3, 0, 0)];
    expect(quickPlaces(proxies, [], 2)).toHaveLength(2);
    expect(quickPlaces(proxies, [], 0)).toHaveLength(0);
  });
});

/** A proxy whose last check answered in `ms` (or did not answer: null). */
const checked = (id: string, ms: number | null, addedAt = 0): ProxyView => ({
  ...proxy(id, addedAt, 0, 0),
  last: ms == null ? { ok: false, at: 1 } : { ok: true, latencyMs: ms, at: 1 },
});
const ids = (places: ChangePlace[]) => places.map((c) => (c.kind === "proxy" ? c.proxy.id : c.kind === "group" ? c.group.id : "free"));

describe("nextWorking", () => {
  const checked = (id: string, ok: boolean, latencyMs?: number): ProxyView => ({ ...proxy(id, 1, 0, 0), last: { ok, latencyMs, at: 1 } });
  it("is the fastest that answered, never the one that failed", () => {
    const proxies = [checked("slow", true, 900), checked("failed", true, 10), checked("fast", true, 100), checked("dead", false)];
    expect(nextWorking(proxies, { kind: "proxy", id: "failed" })).toEqual({ kind: "proxy", id: "fast" });
    expect(nextWorking(proxies, null)).toEqual({ kind: "proxy", id: "failed" });
  });
  it("offers nothing when nothing answered", () => {
    expect(nextWorking([checked("dead", false)], null)).toBeNull();
  });
});

describe("changePlaces", () => {
  it("puts the one in use first, then the working ones fastest first", () => {
    const proxies = [checked("slow", 400), checked("fast", 50), checked("mid", 120), checked("used", 900)];
    const got = changePlaces(proxies, [], { kind: "proxy", id: "used" }, 10);
    expect(ids(got.places)).toEqual(["used", "fast", "mid", "slow"]);
    expect(got.working).toBe(4);
  });

  it("never offers one that did not answer, unless it is the one in use", () => {
    const proxies = [checked("dead", null), checked("ok", 80)];
    expect(ids(changePlaces(proxies, [], null, 10).places)).toEqual(["ok"]);
    expect(ids(changePlaces(proxies, [], { kind: "proxy", id: "dead" }, 10).places)).toEqual(["dead", "ok"]);
  });

  it("then the unchecked ones and the groups, used last first, new groups last", () => {
    const proxies = [checked("ok", 80), proxy("used", 1, 1, 300), proxy("fresh", 50, 0, 0)];
    const groups = [group("G", 1, 200), group("new")];
    expect(ids(changePlaces(proxies, groups, null, 10).places)).toEqual(["ok", "used", "G", "fresh", "new"]);
  });

  it("shows the one in use first, whatever its speed, and stops at the number asked for", () => {
    const proxies = [checked("a", 10), checked("b", 20), checked("slow", 900)];
    expect(ids(changePlaces(proxies, [], { kind: "proxy", id: "slow" }, 2).places)).toEqual(["slow", "a"]);
    expect(changePlaces(proxies, [], { kind: "proxy", id: "slow" }, 0).places).toEqual([]);
  });
});

describe("firstPlace", () => {
  it("is the place used last, whatever its speed", () => {
    const proxies = [checked("fast", 40), { ...checked("used", 900), uses: 2, lastUsedAt: 50 }];
    expect(firstPlace(proxies, [])).toEqual({ kind: "proxy", id: "used" });
    expect(firstPlace(proxies, [group("G", 1, 60)])).toEqual({ kind: "group", id: "G" });
  });

  it("with none used, the one added last (the top of its batch); with none of yours, nothing", () => {
    expect(firstPlace([proxy("new", 9, 0, 0), proxy("new2", 9, 0, 0), proxy("old", 1, 0, 0)], [])).toEqual({ kind: "proxy", id: "new" });
    expect(firstPlace([], [])).toBeNull();
  });

  it("of a list added at once takes the fastest that works, never one of an older list", () => {
    const list = (last: (number | null | undefined)[]) =>
      last.map((ms, i) => ({ ...(ms === undefined ? proxy(`p${i}`, 9, 0, 0) : checked(`p${i}`, ms)), addedAt: 9 }));
    const older = { ...checked("older", 1), addedAt: 1 };
    expect(firstPlace([...list([null, 90, 40]), older], [])).toEqual({ kind: "proxy", id: "p2" });
    expect(firstPlace([...list([null, undefined]), older], [])).toEqual({ kind: "proxy", id: "p0" });
    expect(firstPlace(list([null, 90]), [group("G", 0, 0)])).toEqual({ kind: "proxy", id: "p1" });
  });

  it("never a group with no proxies yet: it has nothing to connect through", () => {
    const empty = { ...group("E", 3, 900), size: 0 };
    expect(firstPlace([proxy("p", 1, 0, 0)], [empty])).toEqual({ kind: "proxy", id: "p" });
    expect(firstPlace([], [empty])).toBeNull();
  });
});

describe("firstWorking", () => {
  it("takes the first saved one that answered, else the first", () => {
    const proxies = [checked("a", null), checked("b", 90), checked("c", 20)];
    expect(firstWorking(["a", "b", "c"], proxies)).toBe("b");
    expect(firstWorking(["a"], proxies)).toBe("a");
    expect(firstWorking(["gone"], proxies)).toBeNull();
  });
});

describe("samePlace", () => {
  it("compares places by what they connect to", () => {
    expect(samePlace({ kind: "proxy", id: "a" }, { kind: "proxy", id: "a" })).toBe(true);
    expect(samePlace({ kind: "proxy", id: "a" }, { kind: "group", id: "a" })).toBe(false);
    expect(samePlace(null, { kind: "group", id: "x" })).toBe(false);
  });

});

describe("knownPlace", () => {
  it("keeps a proxy or a group, and reads a free pick saved before 2026-11-30, or anything else, as none", () => {
    expect(knownPlace({ kind: "proxy", id: "a" })).toEqual({ kind: "proxy", id: "a" });
    expect(knownPlace({ kind: "group", id: "g", extra: 1 })).toEqual({ kind: "group", id: "g" });
    expect(knownPlace({ kind: "free", country: "DE", socks5: false })).toBeNull();
    expect(knownPlace({ kind: "proxy" })).toBeNull();
    expect(knownPlace({ kind: "proxy", id: "" })).toBeNull();
    expect(knownPlace(null)).toBeNull();
    expect(knownPlace("proxy")).toBeNull();
  });
});

describe("names and tabs", () => {
  it("finds a free name for a new group", () => {
    const groups = [group("Pasted 3 Oct"), group("pasted 3 oct 2")];
    expect(freeGroupName(groups, "Pasted 3 Oct")).toBe("Pasted 3 Oct 3");
    expect(freeGroupName(groups, "Working 3 Oct")).toBe("Working 3 Oct");
  });

  it("lists each kind of place on its own tab, and nothing picked on My proxies", () => {
    expect(tabOf({ kind: "proxy", id: "a" })).toBe("proxies");
    expect(tabOf({ kind: "group", id: "g" })).toBe("groups");
    expect(tabOf(null)).toBe("proxies");
  });
});

describe("the day a place expires", () => {
  it("is one day of the calendar written year-month-day, as the library keeps it", () => {
    expect(cleanDate("2026-11-14")).toBe("2026-11-14");
    expect(cleanDate("2028-02-29")).toBe("2028-02-29");
    for (const wrong of ["2026-02-29", "2026-04-31", "2026-13-01", "14.11.2026", "1999-12-31", ""]) expect(cleanDate(wrong)).toBeNull();
  });

  it("counts calendar days: 0 on its last day, below 0 once past", () => {
    expect(daysLeft("2026-11-14", "2026-11-14")).toBe(0);
    expect(daysLeft("2027-01-02", "2026-12-30")).toBe(3);
    expect(daysLeft("2028-03-01", "2028-02-28")).toBe(2);
    expect(daysLeft("2026-11-14", "2026-11-16")).toBe(-2);
  });

  it("reads quiet with time left, amber in its last three days, red once past", () => {
    const today = "2026-11-10";
    expect(expiryOf(undefined, today)).toBeNull();
    expect(expiryOf("2026-11-22", today)).toEqual({ days: 12, words: "12 days left", tone: "quiet" });
    expect(expiryOf("2026-11-13", today)).toEqual({ days: 3, words: "3 days left", tone: "warn" });
    expect(expiryOf("2026-11-11", today)).toEqual({ days: 1, words: "1 day left", tone: "warn" });
    expect(expiryOf("2026-11-10", today)).toEqual({ days: 0, words: "Expires today", tone: "warn" });
    expect(expiryOf("2026-11-01", today)).toEqual({ days: -9, words: "Expired", tone: "danger" });
  });

  it("is said with its year only when it is not this year's", () => {
    expect(dayWords("2026-11-14", "2026-10-15")).toBe("14 Nov");
    expect(dayWords("2027-01-02", "2026-10-15")).toBe("2 Jan 2027");
  });
});

describe("nextGroupName", () => {
  const g = (name: string) => ({ name }) as unknown as GroupView;
  it("offers the number after how many groups there are", () => {
    expect(nextGroupName([])).toBe("Group 1");
    expect(nextGroupName([g("Streaming"), g("Work")])).toBe("Group 3");
  });
  it("skips a number a group already has", () => {
    expect(nextGroupName([g("Group 3"), g("Work")])).toBe("Group 4");
    expect(nextGroupName([g("group 2")])).toBe("Group 3");
  });
});
