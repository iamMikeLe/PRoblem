import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandlers } from "./types.ts";

export const appHandlers = {
  "app:reportError": ({ state }, raw) => {
    state.errors.push(ipcContract["app:reportError"].input.parse(raw));
    return ok(null);
  },
  "settings:get": ({ state }) => ok(state.settings),
  "settings:update": ({ state }, raw) => {
    state.settings = ipcContract["settings:update"].input.parse(raw);
    return ok(state.settings);
  },
  "editor:open": ({ state }, raw) => {
    ipcContract["editor:open"].input.parse(raw);
    return state.editorError ? fail(state.editorError) : ok(null);
  },
  "activity:list": ({ state }) => ok(state.activity),
  "activity:markRead": ({ state }, raw) => {
    const { ids } = ipcContract["activity:markRead"].input.parse(raw);
    state.activity = state.activity.map((item) =>
      ids === undefined || ids.includes(item.id) ? { ...item, read: true } : item,
    );
    return ok(null);
  },
  "updates:get": ({ state }) => ok(state.updateInfo),
  "updates:check": ({ state }) => ok(state.updateInfo.state),
  "updates:install": ({ state }) => (state.installError ? fail(state.installError) : ok(null)),
} satisfies StubHandlers;
