import { realpathSync } from "node:fs";
import { isAbsolute, posix } from "node:path";

/**
 * A path as Claude gives it, made relative to the review's folder. Paths that leave the folder are
 * refused: they end up in an editor command line (`editor:open`).
 */
export function normalizeFindingPath(file: string, workdir: string): string | undefined {
  let path = file.replaceAll("\\", "/");
  if (isAbsolute(path)) {
    const roots = [workdir, realpathOrSelf(workdir)].map((root) =>
      root.replaceAll("\\", "/").replace(/\/+$/, ""),
    );
    const root = roots.find((candidate) => path.startsWith(`${candidate}/`));
    if (root === undefined) return undefined;
    path = path.slice(root.length + 1);
  }
  if (path.startsWith("~")) return undefined;
  const normalized = posix.normalize(path).replace(/^(\.\/)+/, "");
  if (
    normalized === "." ||
    normalized === "" ||
    normalized.startsWith("../") ||
    normalized === ".."
  )
    return undefined;
  if (normalized.split("/").some((part) => part.toLowerCase() === ".git")) return undefined;
  return normalized;
}

function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
