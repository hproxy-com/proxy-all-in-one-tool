import { beforeEach, describe, expect, it } from "vitest";
import { profiles } from "./profiles";

describe("profiles", () => {
  beforeEach(() => profiles.reset());

  it("starts with one profile, which holds every place", () => {
    const s = profiles.snapshot();
    expect(s.list.map((p) => p.name)).toEqual(["Main"]);
    expect(profiles.of("p-anything")).toBe(s.active);
  });

  it("puts a new profile in use, under a name no other one has", () => {
    const id = profiles.create("main", { killSwitch: true });
    const s = profiles.snapshot();
    expect(s.active).toBe(id);
    expect(s.list.map((p) => p.name)).toEqual(["Main", "main 2"]);
    expect(s.list[1].settings).toEqual({ killSwitch: true });
  });

  it("keeps each place where it was put, the rest in the first profile", () => {
    const b = profiles.create("Business", {});
    profiles.place(["p-1", "g-7"], b);
    expect(profiles.of("p-1")).toBe(b);
    expect(profiles.of("g-7")).toBe(b);
    expect(profiles.of("p-2")).toBe("main");
  });

  it("moves the places of a removed profile to the first of the others, and puts that one in use", () => {
    const b = profiles.create("Business", {});
    profiles.place(["p-1"], b);
    profiles.remove(b);
    const s = profiles.snapshot();
    expect(s.list.map((p) => p.id)).toEqual(["main"]);
    expect(s.active).toBe("main");
    expect(profiles.of("p-1")).toBe("main");
  });

  it("gives the places of a removed first profile to the next one", () => {
    const b = profiles.create("Business", {});
    profiles.place(["p-1"], "main");
    profiles.remove("main");
    expect(profiles.snapshot().list[0].id).toBe(b);
    expect(profiles.of("p-1")).toBe(b);
    expect(profiles.of("p-never-named")).toBe(b);
  });

  it("never removes the last profile", () => {
    profiles.remove("main");
    expect(profiles.snapshot().list.map((p) => p.id)).toEqual(["main"]);
  });

  it("renames without taking another profile's name, and refuses an empty one", () => {
    const b = profiles.create("Business", {});
    profiles.rename(b, "Main");
    expect(profiles.snapshot().list[1].name).toBe("Main 2");
    profiles.rename(b, "   ");
    expect(profiles.snapshot().list[1].name).toBe("Main 2");
  });

  it("writes a profile's settings only when they changed", () => {
    let told = 0;
    const off = profiles.subscribe(() => told++);
    profiles.keep("main", { killSwitch: true });
    profiles.keep("main", { killSwitch: true });
    off();
    expect(told).toBe(1);
    expect(profiles.snapshot().list[0].settings).toEqual({ killSwitch: true });
  });

  it("remembers the place connected through last, per profile", () => {
    const b = profiles.create("Business", {});
    profiles.remember(b, "p-3");
    profiles.remember("main", "g-1");
    const s = profiles.snapshot();
    expect(s.list.find((p) => p.id === b)?.last).toBe("p-3");
    expect(s.list.find((p) => p.id === "main")?.last).toBe("g-1");
  });
});
