import { ipcContract } from "@problem/shared";
import { fail, ok, type StubHandler } from "./types.ts";

export const handleFindings: StubHandler = (ctx, channel, raw) => {
  const { state } = ctx;
  switch (channel) {
    case "findings:list": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.findings[id] ?? []);
    }
    case "security:scan": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.securityScans[id] ?? null);
    }
    case "search:query":
      return ok(state.searchResults);
    case "findings:counts": {
      const counts = Object.entries(state.findings).map(([id, list]) => {
        const open = list.filter((f) => f.verdict === "open" && f.withdrawnReason === null);
        return [
          id,
          { open: open.length, blockers: open.filter((f) => f.severity === "blocker").length },
        ];
      });
      return ok(Object.fromEntries(counts));
    }
    case "findings:setVerdict": {
      const { id, number, verdict } = ipcContract[channel].input.parse(raw);
      const list = state.findings[id] ?? [];
      const current = list.find((f) => f.number === number);
      if (!current) return fail({ code: "finding_not_found", message: "Finding not found" });
      const updated = { ...current, verdict, changedSinceVerdict: false };
      state.findings[id] = list.map((f) => (f.number === number ? updated : f));
      return ok(updated);
    }
    default:
      return undefined;
  }
};
