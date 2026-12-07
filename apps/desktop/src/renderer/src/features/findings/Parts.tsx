import { Badge, Body1Strong, makeStyles, tokens } from "@fluentui/react-components";
import type { Severity } from "@problem/shared";
import { type ReactNode, useId } from "react";
import { SEVERITY } from "./model.ts";

const useStyles = makeStyles({
  part: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, minWidth: 0 },
  partHeading: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    margin: 0,
    color: tokens.colorNeutralForeground2,
    paddingBottom: tokens.spacingVerticalXS,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  partIcon: { fontSize: tokens.fontSizeBase400, color: tokens.colorNeutralForeground3 },
});

/** One titled part of the detail: Problem, How to reproduce, Suggestion. */
export function Part({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  const id = useId();
  return (
    <section className={styles.part} aria-labelledby={id}>
      <Body1Strong as="h4" id={id} className={styles.partHeading}>
        <span className={styles.partIcon} aria-hidden>
          {icon}
        </span>
        {title}
      </Body1Strong>
      {children}
    </section>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { label, color } = SEVERITY[severity];
  return (
    <Badge appearance="tint" color={color} shape="rounded">
      {label}
    </Badge>
  );
}
