import { describe, expect, it } from "vitest";
import { parseAppEvent, UpdateStateSchema } from "../src/index.ts";

describe("update state", () => {
  it("accepts each state, as a value and inside an event", () => {
    const states = [
      { status: "idle" },
      { status: "checking" },
      { status: "available", version: "0.2.0" },
      { status: "downloaded", version: "0.2.0" },
      { status: "error", message: "offline" },
    ];
    for (const state of states) {
      expect(UpdateStateSchema.parse(state)).toEqual(state);
      expect(parseAppEvent({ type: "app.update", state })?.type).toBe("app.update");
    }
  });

  it("rejects an unknown state and a state without its detail", () => {
    expect(UpdateStateSchema.safeParse({ status: "installing" }).success).toBe(false);
    expect(UpdateStateSchema.safeParse({ status: "downloaded" }).success).toBe(false);
    expect(parseAppEvent({ type: "app.update", state: { status: "x" } })).toBeUndefined();
  });
});
