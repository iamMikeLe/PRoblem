import type { AppSettings, UpdateSettingsRequest } from "@problem/shared";
import type { ActivityService } from "../activity/service.ts";
import type { ChangesService } from "../changes/service.ts";
import type { SessionService } from "../claude/sessions.ts";
import type { EditorOpener } from "../editor/open.ts";
import { AppFailure, type Logger } from "../errors.ts";
import type { FindingsService } from "../findings/service.ts";
import type { GitHubService } from "../github/service.ts";
import type { ProjectService } from "../projects/service.ts";
import type { ReviewService } from "../reviews/service.ts";
import type { SearchService } from "../search/service.ts";
import type { UpdateService } from "../updates/service.ts";
import type { IpcHandlers } from "./dispatcher.ts";

export interface HandlerDeps {
  projects: ProjectService;
  reviews: ReviewService;
  sessions: SessionService;
  findings: FindingsService;
  changes: ChangesService;
  github: GitHubService;
  search: SearchService;
  activity: ActivityService;
  updates: UpdateService;
  log: Logger;
  /** Opens a URL in the user's browser (already checked to be a github.com link). */
  openExternal: (url: string) => Promise<void>;
  settings: { get(): AppSettings; update(request: UpdateSettingsRequest): AppSettings };
  editor: EditorOpener;
  /** Shows the native folder picker; resolves with the chosen folder or `null`. */
  pickFolder: () => Promise<string | null>;
}

/** An https link to github.com itself (not a subdomain, no credentials in the URL). */
export function isGitHubUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "github.com" &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

/** Binds every IPC channel to the use case that implements it. */
export function createHandlers({
  projects,
  reviews,
  sessions,
  findings,
  changes,
  github,
  search,
  activity,
  updates,
  log,
  openExternal,
  settings,
  editor,
  pickFolder,
}: HandlerDeps): IpcHandlers {
  return {
    "projects:list": () => projects.list(),
    "projects:create": (input) => projects.create(input),
    "projects:update": ({ id, patch }) => projects.update(id, patch),
    "projects:remove": ({ id }) => {
      projects.remove(id);
      return null;
    },
    "projects:branches": ({ id }) => reviews.branches(id),
    "projects:trustGit": ({ projectId }) => projects.trustGit(projectId),
    "projects:trustPreview": ({ projectId }) => projects.trustPreview(projectId),
    "reviews:list": () => reviews.list(),
    "reviews:create": async (input) => {
      // The restart waits for this: the review's first turn must not start during the quit.
      return updates.guardWork("create", async () => {
        const review = await reviews.create(input);
        // Claude starts reviewing right away, knowing what reviewers already said on the PR.
        sessions.start(review, await github.firstDigest(review));
        return reviews.get(review.id);
      });
    },
    "reviews:close": async ({ id }) => {
      return updates.guardWork("change", async () => {
        // Stop Claude first, so nothing runs in the folder while it is removed or switched back.
        await sessions.cancel(id);
        return reviews.close(id);
      });
    },
    "reviews:events": ({ id }) => {
      reviews.get(id);
      return sessions.entries(id);
    },
    "reviews:send": (input) => {
      updates.assertNotInstalling();
      sessions.send(input);
      return null;
    },
    "reviews:checkUpdate": ({ id }) => reviews.checkUpdate(id),
    // The folder must not move under Claude's feet: no turn runs or starts during a refresh.
    "reviews:refresh": ({ id }) =>
      updates.guardWork("change", () => sessions.withoutTurns(id, () => reviews.refresh(id))),
    "changes:files": ({ id }) => changes.files(id),
    "search:query": ({ text }) => search.query(text),
    "app:reportError": (report) => {
      log.error("renderer error", report);
      return null;
    },
    "github:conversation": ({ id }) => github.conversation(id),
    "github:preview": ({ id }) => github.preview(id),
    // A post in flight holds the restart back, like a refresh.
    "github:post": (input) => updates.guardWork("post", () => github.post(input)),
    "github:open": async ({ url }) => {
      if (!isGitHubUrl(url))
        throw new AppFailure("invalid_url", "Only github.com links can be opened");
      await openExternal(url);
      return null;
    },
    "changes:file": ({ id, path }) => changes.file(id, path),
    "reviews:setFixMode": ({ id, fixMode }) => sessions.setFixMode(id, fixMode),
    "approvals:list": () => sessions.approvals(),
    "approvals:decide": (input) => {
      sessions.decide(input);
      return null;
    },
    "reviews:stop": async ({ id }) => {
      await sessions.stop(id);
      return null;
    },
    "claude:catalog": () => sessions.catalog(),
    "findings:list": ({ id }) => findings.list(id),
    "findings:counts": () => findings.counts(),
    "findings:setVerdict": (input) => findings.setVerdict(input),
    "security:scan": ({ id }) => findings.securityScan(id),
    "settings:get": () => settings.get(),
    "settings:update": (input) => settings.update(input),
    "editor:open": async (input) => {
      await editor.open(input);
      return null;
    },
    "dialog:pickFolder": () => pickFolder(),
    "activity:list": () => activity.list(),
    "activity:markRead": (input) => {
      activity.markRead(input);
      return null;
    },
    "updates:get": () => updates.info(),
    "updates:check": () => updates.check(),
    "updates:install": () => {
      updates.install();
      return null;
    },
  };
}
