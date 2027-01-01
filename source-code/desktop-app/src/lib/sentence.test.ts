import { describe, expect, it } from "vitest";
import { firstSentence } from "./sentence";

describe("firstSentence", () => {
  it("takes the first sentence and leaves the rest", () => {
    expect(firstSentence("How many proxies are checked at the same time. More is quicker.")).toBe("How many proxies are checked at the same time.");
    expect(firstSentence("How long to wait for a proxy. Up to two minutes.")).toBe("How long to wait for a proxy.");
  });

  it("keeps a text of one sentence whole, with or without its stop", () => {
    expect(firstSentence("How many more times to try a proxy that did not answer.")).toBe("How many more times to try a proxy that did not answer.");
    expect(firstSentence("No stop here")).toBe("No stop here");
  });

  it("does not stop inside an address or before an s", () => {
    expect(firstSentence("It listens on 127.0.0.1:8080. Sites see another one.")).toBe("It listens on 127.0.0.1:8080.");
    expect(firstSentence("Works! some more")).toBe("Works!");
  });

  it("reads a text wrapped over lines as one line", () => {
    expect(firstSentence("Which sites use\n            the proxy. More.")).toBe("Which sites use the proxy.");
  });
});
