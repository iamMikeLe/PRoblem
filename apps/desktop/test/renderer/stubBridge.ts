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
import { handleApp } from "./stub/app.ts";
import { handleFindings } from "./stub/findings.ts";
import { handleGithub } from "./stub/github.ts";
import { handleProjects } from "./stub/projects.ts";
import { handleReviews } from "./stub/reviews.ts";
import { fail, type StubContext, type StubHandler, type StubState } from "./stub/types.ts";

export { makeActivity, makeFinding, makeProject, makeReview } from "./stub/factories.ts";
export type { StubCall, StubState } from "./stub/types.ts";

/** One handler per feature, in `stub/`. A new channel goes to the handler of its feature. */
const handlers: StubHandler[] = [
  handleProjects,
  handleReviews,
  handleGithub,
  handleFindings,
  handleApp,
];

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
    for (const handler of handlers) {
      const result = handler(ctx, channel, raw);
      if (result) return result;
    }
    return fail({ code: "unknown_channel", message: `The stub has no handler for ${channel}.` });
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
