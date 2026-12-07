import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandlers } from "./types.ts";

export const findingsHandlers = {
  "findings:list": ({ state }, raw) => {
    const { id } = ipcContract["findings:list"].input.parse(raw);
    return ok(state.findings[id] ?? []);
  },
  "security:scan": ({ state }, raw) => {
    const { id } = ipcContract["security:scan"].input.parse(raw);
    return ok(state.securityScans[id] ?? null);
  },
  "search:query": ({ state }) => ok(state.searchResults),
  "findings:counts": ({ state }) => {
    const counts = Object.entries(state.findings).map(([id, list]) => {
      const open = list.filter((f) => f.verdict === "open" && f.withdrawnReason === null);
      return [
        id,
        { open: open.length, blockers: open.filter((f) => f.severity === "blocker").length },
      ];
    });
    return ok(Object.fromEntries(counts));
  },
  "findings:setVerdict": ({ state }, raw) => {
    const { id, number, verdict } = ipcContract["findings:setVerdict"].input.parse(raw);
    const list = state.findings[id] ?? [];
    const current = list.find((f) => f.number === number);
    if (!current) return fail({ code: "finding_not_found", message: "Finding not found" });
    const updated = { ...current, verdict, changedSinceVerdict: false };
    state.findings[id] = list.map((f) => (f.number === number ? updated : f));
    return ok(updated);
  },
} satisfies StubHandlers;
