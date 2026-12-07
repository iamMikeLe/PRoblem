import type { DatabaseSync } from "node:sqlite";
import type { ActivityService } from "../activity/service.ts";
import { AppFailure, type Logger } from "../errors.ts";
import type { GhClient } from "../git/gh.ts";
import { getProject } from "../projects/repository.ts";
import { getReviewRecord } from "./repository.ts";

/** What the review modules share: the database, `gh`, the log and the clock. */
export interface ReviewContext {
  db: DatabaseSync;
  gh: GhClient;
  log: Logger;
  /** The Activity feed: new commits found by a check (ADR 0015). */
  activity?: Pick<ActivityService, "record" | "last" | "resolve"> | undefined;
  now: () => Date;
}

export const shortSha = (sha: string) => sha.slice(0, 8);

export function projectOrFail(db: DatabaseSync, projectId: string) {
  const project = getProject(db, projectId);
  if (!project) throw new AppFailure("project_not_found", "Project not found");
  return project;
}

/** The record of an open review, or `review_not_found`. */
export function openRecord(db: DatabaseSync, id: string) {
  const record = getReviewRecord(db, id);
  if (!record || record.closedAt !== null)
    throw new AppFailure("review_not_found", "Review not found");
  return record;
}
