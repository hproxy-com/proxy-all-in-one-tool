import { describe, expect, it } from "vitest";
import { merged, travels, whole } from "./profileSync";

describe("the profiles kept in the account", () => {
  it("carries a profile's own settings only, in their order, nothing empty", () => {
    expect(travels({ routeSites: "", killSwitch: true, theme: "dark", routeMode: "only" } as never)).toEqual({ killSwitch: true, routeMode: "only" });
    expect(Object.keys(travels({ routeMode: "all", wholeComputer: false }))).toEqual(["wholeComputer", "routeMode"]);
  });

  it("reads what the copy leaves out as the app's default", () => {
    const s = whole({ routeMode: "only" });
    expect(s.routeMode).toBe("only");
    expect(s.routeSites).toBe("");
    expect(s.killSwitch).toBe(true);
  });

  it("keeps both sides at the first read: the account's, then this computer's it lacks", () => {
    const theirs = [
      { id: "main", name: "Personal", settings: {} },
      { id: "pb", name: "Business", settings: {} },
    ];
    const mine = [
      { id: "main", name: "Main", settings: {} },
      { id: "px", name: "business", settings: {} },
      { id: "py", name: "Travel", settings: {} },
    ];
    expect(merged(theirs, mine).map((p) => p.name)).toEqual(["Personal", "Business", "Travel"]);
  });
});
