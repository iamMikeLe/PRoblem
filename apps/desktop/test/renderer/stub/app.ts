import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandler } from "./types.ts";

export const handleApp: StubHandler = (ctx, channel, raw) => {
  const { state } = ctx;
  switch (channel) {
    case "app:reportError":
      state.errors.push(ipcContract[channel].input.parse(raw));
      return ok(null);
    case "settings:get":
      return ok(state.settings);
    case "settings:update":
      state.settings = ipcContract[channel].input.parse(raw);
      return ok(state.settings);
    case "editor:open":
      ipcContract[channel].input.parse(raw);
      return state.editorError ? fail(state.editorError) : ok(null);
    case "activity:list":
      return ok(state.activity);
    case "activity:markRead": {
      const { ids } = ipcContract[channel].input.parse(raw);
      state.activity = state.activity.map((item) =>
        ids === undefined || ids.includes(item.id) ? { ...item, read: true } : item,
      );
      return ok(null);
    }
    default:
      return undefined;
  }
};
