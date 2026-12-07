import { type ClaudeCatalog, ClaudeCatalogSchema } from "@problem/shared";
import type { Logger } from "../errors.ts";
import type { ClaudeQuery } from "./sessionTypes.ts";

/** Claude Code's model aliases, shown until the real list arrives with the first turn. */
const FALLBACK_CATALOG: ClaudeCatalog = {
  models: [
    { value: "opus", displayName: "Opus", description: "Most capable" },
    { value: "sonnet", displayName: "Sonnet", description: "Fast and capable" },
    { value: "haiku", displayName: "Haiku", description: "Fastest" },
  ],
  commands: [],
};

export interface CatalogLoader {
  get(): ClaudeCatalog;
  /** Loads models and slash commands once per app run, from the first turn that starts. */
  load(query: ClaudeQuery): void;
}

export function createCatalogLoader(log: Logger): CatalogLoader {
  let catalog = FALLBACK_CATALOG;
  let requested = false;
  return {
    get: () => catalog,
    load(query) {
      if (requested) return;
      requested = true;
      Promise.all([query.supportedModels(), query.supportedCommands()])
        .then(([models, commands]) => {
          const parsed = ClaudeCatalogSchema.safeParse({ models, commands });
          // The composer has its own "Default model" choice (model = null), so drop Claude Code's.
          if (parsed.success) {
            catalog = {
              ...parsed.data,
              models: parsed.data.models.filter((model) => model.value !== "default"),
            };
          } else log.error("unexpected model or command list from Claude Code");
        })
        .catch((error: unknown) => {
          requested = false;
          log.error("could not load models and commands", { error });
        });
    },
  };
}
