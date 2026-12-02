# Commit messages

Conventional Commits, as in the existing history:

```
<type>(<scope>): <description>
```

- **Type**: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci` or `chore`.
- **Scope**: the package or area: `desktop`, `shared` or `claude` (the `.claude/` setup). Leave it
  out for repo-wide changes (`chore: ...`, `docs: ...`).
- **Description**: lower case after the colon, imperative, no trailing period, at most 72
  characters, describing the change at the feature level rather than listing files.
- **Issue**: a `Refs #<number>` line at the end of the body when the commit belongs to an issue.
- **Body** (optional): a blank line, then why the change was made, wrapped at 100 characters.

```
fix(desktop): keep the finding selected after a refresh

The list was rebuilt from scratch on every refetch, so the selection
pointed at a row that no longer existed.

Refs #57
```

Don'ts:
- Don't stage with `git add -A` or `git add .`; name the files.
- Don't skip hooks with `--no-verify`.
- Don't amend a commit that's already pushed.
