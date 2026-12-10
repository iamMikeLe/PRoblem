/**
 * Whether a file name is `.git` once Windows (NTFS, FAT) has resolved it, the way git's
 * `core.protectNTFS` does, on every platform (a repository can be opened on another system):
 * case does not matter, a trailing dot or space is dropped (`.git.`, `.git `), an alternate data
 * stream is cut off (`.git::$INDEX_ALLOCATION`), and the 8.3 short name (`GIT~1`) is the same
 * folder. `.github` and `.gitignore` are not.
 */
export function isDotGitName(name: string): boolean {
  const base = (name.split(":")[0] ?? "").replace(/[. ]+$/, "").toLowerCase();
  return base === ".git" || /^git~\d+$/.test(base);
}
