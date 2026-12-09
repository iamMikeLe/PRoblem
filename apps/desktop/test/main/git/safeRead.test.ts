import { describe, expect, it } from "vitest";
import { cleanText } from "../../../src/main/git/safeRead.ts";

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

describe("cleanText", () => {
  it("drops control, zero-width, bidi and line separator characters", () => {
    const dirty = `a${cp(0x0a, 0x1b, 0x2028, 0x2029, 0x061c, 0x200b, 0x200d, 0xfeff, 0x202e, 0x2066)}b`;
    expect(cleanText(dirty)).toBe("ab");
  });

  it("cuts by code points, never in the middle of a surrogate pair", () => {
    const emoji = cp(0x1f600);
    const cut = cleanText(emoji.repeat(5), 3);
    expect(cut).toBe(`${emoji.repeat(3)}…`);
    expect(cleanText("abc", 3)).toBe("abc");
  });
});
