import { describe, expect, it } from "vitest";
import { fitting } from "./ProxiesTable";

describe("the Proxies table's columns", () => {
  const chosen = ["protocol", "where", "speed", "data", "last"] as const;

  it("shows every chosen column while the width is unknown or wide enough", () => {
    expect(fitting(chosen, 0)).toEqual([...chosen]);
    expect(fitting(chosen, 1400)).toEqual([...chosen]);
  });

  it("lets the least needed give way first, the name, where and speed last", () => {
    expect(fitting(chosen, 860)).toEqual(["where", "speed", "data"]);
    expect(fitting(chosen, 760)).toEqual(["where", "speed"]);
    expect(fitting(chosen, 700)).toEqual(["speed"]);
    expect(fitting([...chosen, "note"], 1000)).not.toContain("note");
  });
});
