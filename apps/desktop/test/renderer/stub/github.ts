import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandlers } from "./types.ts";

export const githubHandlers = {
  "github:conversation": ({ state }, raw) => {
    const { id } = ipcContract["github:conversation"].input.parse(raw);
    return ok(state.conversations[id] ?? { status: "none", reason: "No pull request." });
  },
  "github:preview": ({ state }, raw) => {
    const { id } = ipcContract["github:preview"].input.parse(raw);
    return ok(state.previews[id] ?? { status: "none", reason: "No pull request." });
  },
  "github:post": ({ state }, raw) => {
    const request = ipcContract["github:post"].input.parse(raw);
    if (state.postError) return fail(state.postError);
    state.posts.push(request);
    return ok({ url: "https://github.com/acme/payments/pull/7#pullrequestreview-1" });
  },
  "github:open": ({ state }, raw) => {
    const { url } = ipcContract["github:open"].input.parse(raw);
    state.opened.push(url);
    return ok(null);
  },
} satisfies StubHandlers;
