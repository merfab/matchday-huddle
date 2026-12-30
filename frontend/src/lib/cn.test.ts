import { describe, expect, it } from "vitest";

import { cn } from "./cn";

describe("cn", () => {
  it("joins truthy values and drops falsy ones", () => {
    expect(cn("a", false, "b", null, undefined, "c")).toBe("a b c");
  });

  it("merges conflicting tailwind utilities with last-wins", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
    expect(cn("text-red-500", "text-green-500")).toBe("text-green-500");
  });

  it("preserves non-conflicting utilities", () => {
    expect(cn("p-2", "text-sm")).toBe("p-2 text-sm");
  });

  it("handles conditional class objects via clsx", () => {
    expect(cn({ "p-2": true, "p-4": false, hidden: true })).toBe("p-2 hidden");
  });

  it("flattens nested arrays of classes", () => {
    expect(cn(["p-2", ["text-sm", null]], "font-bold")).toBe(
      "p-2 text-sm font-bold",
    );
  });
});
