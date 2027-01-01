import { describe, expect, it } from "vitest";
import { frameFor, RAIL_FROM, WIDE_FROM } from "./frame";

describe("the frame a window gets", () => {
  it("goes from the bottom bar to the narrow column to the whole sidebar", () => {
    expect(frameFor(390)).toBe("phone");
    expect(frameFor(RAIL_FROM)).toBe("rail");
    expect(frameFor(WIDE_FROM - 1)).toBe("rail");
    expect(frameFor(1280)).toBe("wide");
    expect(frameFor(2560)).toBe("wide");
  });

  it("keeps the frame on screen a little past its edge, so a dragged window does not flicker", () => {
    expect(frameFor(WIDE_FROM - 5, "wide")).toBe("wide");
    expect(frameFor(WIDE_FROM - 5, "rail")).toBe("rail");
    expect(frameFor(WIDE_FROM - 40, "wide")).toBe("rail");
    expect(frameFor(RAIL_FROM - 5, "rail")).toBe("rail");
    expect(frameFor(RAIL_FROM - 5, "phone")).toBe("phone");
    expect(frameFor(RAIL_FROM - 40, "rail")).toBe("phone");
  });

  it("goes straight to the right frame when a window jumps", () => {
    expect(frameFor(400, "wide")).toBe("phone");
    expect(frameFor(1900, "phone")).toBe("wide");
  });
});
