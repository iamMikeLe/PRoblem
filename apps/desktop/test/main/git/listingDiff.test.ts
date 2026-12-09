import { describe, expect, it } from "vitest";
import { describeListingChange } from "../../../src/main/git/listingDiff.ts";

const entry = (name: string, hash: string) => `${name}\0${hash}`;

describe("describeListingChange", () => {
  const before = [
    entry("config", "a"),
    entry("hooks/pre-commit", "b"),
    entry("info/attributes", "c"),
  ];

  it("is empty when nothing differs", () => {
    expect(describeListingChange(before, [...before])).toBe("");
  });

  it("names what was added, changed and removed", () => {
    const now = [
      entry("config", "z"),
      entry("hooks/pre-commit", "b"),
      entry("hooks/post-checkout", "d"),
    ];
    expect(describeListingChange(before, now)).toBe(
      "“config” changed, “hooks/post-checkout” added, “info/attributes” removed",
    );
  });

  it("lists at most ten names and counts the rest", () => {
    const now = Array.from({ length: 13 }, (_, i) => entry(`hooks/h${i}`, "x"));
    const text = describeListingChange([], now);
    expect(text.split(",")).toHaveLength(10);
    expect(text).toMatch(/“hooks\/h9” added and 3 more$/);
  });

  it("cleans names that came from a folder a review could write", () => {
    expect(describeListingChange([], [entry("hooks/a\nb‮", "x")])).toBe("“hooks/ab” added");
  });
});
