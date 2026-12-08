import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, sep } from "node:path";
import { AppFailure } from "../errors.ts";

/**
 * Reading files in a folder a review could have written (ADR 0021): every failure refuses
 * (`checkout_failed`) instead of being taken for "not there".
 */

/** Refuses to run git. `what` says what looked wrong. */
export function refuse(what: string): never {
  throw new AppFailure(
    "checkout_failed",
    `Refusing to run git in this folder: ${what}. Something changed its .git. For a review's own folder, close the review. For a project folder, check its .git yourself (config, hooks, and any file that points elsewhere), then choose "Trust this project's git again" in the project's settings; close a review that runs there first.`,
  );
}

/**
 * Where a pointer's text leads, the way git follows it: the operating system resolves the joined
 * path one component at a time, so `link/..` goes to the link target's parent. `resolve()` or
 * `join()` would fold `..` away as text first and name another folder. Refuses when it cannot be
 * followed.
 */
export function followPointer(base: string, text: string): string {
  try {
    return realpathSync.native(isAbsolute(text) ? text : `${base}${sep}${text}`);
  } catch {
    return refuse("a pointer in its .git cannot be followed");
  }
}

/** Whether something is at `path` (a link counts). Only "not there" is `false`; anything else refuses. */
export function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    return refuse(`${path} cannot be checked`);
  }
}

/**
 * The content of a regular file a review could have written. A FIFO or device in its place would
 * block or stall the main process, so anything else refuses; opened without following symbolic
 * links and without waiting, then checked on the open handle (no swap between check and read).
 */
export function readRegular(path: string, what: string): Buffer {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    if (!fstatSync(fd).isFile()) return refuse(`${what} is not a regular file`);
    return readFileSync(fd);
  } catch (error) {
    if (error instanceof AppFailure) throw error;
    return refuse(`${what} cannot be read`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

/** A regular file's hash, `"absent"` when there is none; anything else refuses. */
export function fileHash(path: string, what: string): string {
  return exists(path) ? sha256(readRegular(path, what)) : "absent";
}
