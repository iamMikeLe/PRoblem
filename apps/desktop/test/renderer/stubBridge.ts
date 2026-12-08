import {
  type AppEvent,
  DEFAULT_SETTINGS,
  type IpcChannel,
  type IpcInput,
  type IpcOutput,
  type IpcResult,
  ipcSchemas,
  type ProblemBridge,
  type Project,
  type Review,
} from "@problem/shared";
import { appHandlers } from "./stub/app.ts";
import { changesHandlers } from "./stub/changes.ts";
import { findingsHandlers } from "./stub/findings.ts";
import { githubHandlers } from "./stub/github.ts";
import { projectsHandlers } from "./stub/projects.ts";
import { reviewsHandlers } from "./stub/reviews.ts";
import type { StubChannelHandler, StubContext, StubState } from "./stub/types.ts";

export { makeActivity, makeFinding, makeProject, makeReview } from "./stub/factories.ts";
export type { StubCall, StubState } from "./stub/types.ts";

/**
 * One handler per channel, merged from the feature files in `stub/`. The annotation makes a
 * channel without a stub a compile error, like the old exhaustive `switch`.
 */
const handlers: { [C in IpcChannel]: StubChannelHandler } = {
  ...projectsHandlers,
  ...reviewsHandlers,
  ...changesHandlers,
  ...githubHandlers,
  ...findingsHandlers,
  ...appHandlers,
};

/**
 * Installs `window.problem` with an in-memory main process. Inputs are parsed with the
 * shared contract, so a test also fails when the UI sends something main would reject.
 * Remove it in `afterEach` with `removeBridge()`.
 */
export function stubBridge(initial: Project[] = [], reviews: Review[] = []): StubState {
  const listeners = new Set<(event: AppEvent) => void>();
  let nextId = 1;
  const state: StubState = {
    projects: [...initial],
    reviews: [...reviews],
    branches: ["feature/login", "main", "release/1.0"],
    closeNote: null,
    calls: [],
    entries: {},
    findings: {},
    securityScans: {},
    activity: [],
    approvals: [],
    changes: {},
    diffs: {},
    conversations: {},
    previews: {},
    posts: [],
    opened: [],
    searchResults: { reviews: [], findings: [], files: [] },
    errors: [],
    settings: DEFAULT_SETTINGS,
    updateInfo: { version: "0.1.0", enabled: true, state: { status: "idle" } },
    catalog: {
      models: [
        { value: "opus", displayName: "Opus", description: "Most capable" },
        { value: "haiku", displayName: "Haiku", description: "Fastest" },
      ],
      commands: [
        {
          name: "security-review",
          description: "Security review of the changes",
          argumentHint: "",
        },
        { name: "simplify", description: "Simplify the code", argumentHint: "" },
      ],
    },
    pickedFolder: null,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
  };
  const ctx: StubContext = { state, nextId: () => nextId++ };

  async function handle(channel: IpcChannel, raw: unknown): Promise<IpcResult<unknown>> {
    state.calls.push({ channel, input: raw });
    await state.holds?.[channel];
    return handlers[channel](ctx, raw);
  }

  /** Checks the stub's own answers against the contract, like a typed main process would. */
  async function invoke<C extends IpcChannel>(
    channel: C,
    input: IpcInput<C>,
  ): Promise<IpcResult<IpcOutput<C>>> {
    const result = await handle(channel, input);
    return result.ok ? { ok: true, data: ipcSchemas[channel].output.parse(result.data) } : result;
  }

  const bridge: ProblemBridge = {
    invoke,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    platform: "darwin",
  };
  Object.defineProperty(window, "problem", { value: bridge, configurable: true });
  return state;
}

export function removeBridge(): void {
  Reflect.deleteProperty(window, "problem");
}
