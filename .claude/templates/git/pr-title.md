# PR titles

Same format as commit messages:

```
<type>(<scope>): <description>
```

PRs are squash-merged, so the title becomes the commit on the target branch and GitHub appends
` (#<number>)`. A vague title stays in the history for good. Link issues in the PR body with
`Closes #<number>`, one line per issue.

Examples:

```
feat(desktop): Bitbucket Cloud support
fix(shared): accept an empty diff in the review event schema
docs: ADR 0019 parallel review queue
ci: run the quality gate on develop
```
