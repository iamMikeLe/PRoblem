import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandler } from "./types.ts";

export const handleGithub: StubHandler = (ctx, channel, raw) => {
  const { state } = ctx;
  switch (channel) {
    case "changes:files": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.changes[id] ?? { fromSha: "c".repeat(40), toSha: "a".repeat(40), files: [] });
    }
    case "changes:file": {
      const { path } = ipcContract[channel].input.parse(raw);
      const diff = state.diffs[path];
      return diff ? ok(diff) : fail({ code: "file_not_in_changes", message: "Not changed" });
    }
    case "github:conversation": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.conversations[id] ?? { status: "none", reason: "No pull request." });
    }
    case "github:preview": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.previews[id] ?? { status: "none", reason: "No pull request." });
    }
    case "github:post": {
      const request = ipcContract[channel].input.parse(raw);
      if (state.postError) return fail(state.postError);
      state.posts.push(request);
      return ok({ url: "https://github.com/acme/payments/pull/7#pullrequestreview-1" });
    }
    case "github:open": {
      const { url } = ipcContract[channel].input.parse(raw);
      state.opened.push(url);
      return ok(null);
    }
    default:
      return undefined;
  }
};
