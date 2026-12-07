import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandlers } from "./types.ts";

export const changesHandlers = {
  "changes:files": ({ state }, raw) => {
    const { id } = ipcContract["changes:files"].input.parse(raw);
    return ok(state.changes[id] ?? { fromSha: "c".repeat(40), toSha: "a".repeat(40), files: [] });
  },
  "changes:file": ({ state }, raw) => {
    const { path } = ipcContract["changes:file"].input.parse(raw);
    const diff = state.diffs[path];
    return diff ? ok(diff) : fail({ code: "file_not_in_changes", message: "Not changed" });
  },
} satisfies StubHandlers;
