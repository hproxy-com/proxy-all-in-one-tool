import { describe, expect, it } from "vitest";
import type { Place } from "../../lib/places";
import { rowProblem, rowState, rowStopped } from "./rowState";

const a: Place = { kind: "proxy", id: "a" };
const b: Place = { kind: "proxy", id: "b" };
const on = { running: true, connected: a, goingTo: null, failing: false };

describe("what a place's row says about the connection", () => {
  it("knows the one in use, the one being moved to, and the rest", () => {
    expect(rowState(a, on)).toBe("connected");
    expect(rowState(b, on)).toBe("idle");
    expect(rowState(b, { ...on, goingTo: b })).toBe("connecting");
    expect(rowState(a, { ...on, running: false })).toBe("idle");
  });

  it("says a proxy that stopped answering is the one that stopped, and no other", () => {
    expect(rowStopped(a, on)).toBe(false);
    expect(rowStopped(a, { ...on, failing: true })).toBe(true);
    expect(rowStopped(b, { ...on, failing: true })).toBe(false);
    // Moving away from it: the next one is being connected, not stopped.
    expect(rowStopped(b, { ...on, failing: true, goingTo: b })).toBe(false);
  });

  it("gives the reason of the last failed connect to its own place, in plain words", () => {
    const problem = { place: b, words: "Error: timed out: the proxy did not answer" };
    expect(rowProblem(b, { problem })).toBe("Timed out: the proxy did not answer");
    expect(rowProblem(a, { problem })).toBeNull();
  });
});
