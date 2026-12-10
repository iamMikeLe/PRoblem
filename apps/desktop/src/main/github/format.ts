import { type Finding, neutralizeMentions } from "@problem/shared";

const SEVERITY_LABEL = { blocker: "Blocker", major: "Major", minor: "Minor", nit: "Nit" } as const;

/** A finding as markdown for GitHub. Claude wrote it, so mentions never notify anyone. */
export function formatFinding(finding: Finding, withLocation: boolean): string {
  const where =
    withLocation && finding.file !== null
      ? ` (\`${finding.file}${finding.line === null ? "" : `:${finding.line}`}\`)`
      : "";
  const parts = [
    `**${SEVERITY_LABEL[finding.severity]}: ${finding.title}**${where}`,
    finding.problem,
  ];
  if (finding.reproduction.trim() !== "") {
    parts.push(`**How to reproduce:**\n\n${finding.reproduction}`);
  }
  if (finding.suggestion.trim() !== "") parts.push(`**Suggestion:** ${finding.suggestion}`);
  return neutralizeMentions(parts.join("\n\n"));
}
