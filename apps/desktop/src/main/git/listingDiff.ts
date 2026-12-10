import { cleanText } from "./safeRead.ts";

/** Most names a message lists; the rest are counted. */
const MAX_NAMES = 10;

/** A name in quotes, so one that reads like advice stays a name. */
const quote = (name: string): string => `“${cleanText(name)}”`;

/** The part of a listing entry before its first NUL: the file's path in the git dir. */
const nameOf = (entry: string): string => entry.slice(0, entry.indexOf("\0"));

function byName(listing: readonly string[]): Map<string, string> {
  return new Map(listing.map((entry) => [nameOf(entry), entry]));
}

/**
 * What differs between the listing recorded for a review (`gitTreeListing`) and the one taken now,
 * as short phrases (`hooks/post-checkout added`, `config changed`, `modules/a/config removed`), at
 * most `MAX_NAMES` of them. The names come from a folder a review could write, so they are cleaned.
 * Empty when the two are the same.
 */
export function describeListingChange(recorded: readonly string[], now: readonly string[]): string {
  const before = byName(recorded);
  const after = byName(now);
  const changes: string[] = [];
  for (const [name, entry] of after) {
    const old = before.get(name);
    if (old === undefined) changes.push(`${quote(name)} added`);
    else if (old !== entry) changes.push(`${quote(name)} changed`);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) changes.push(`${quote(name)} removed`);
  }
  if (changes.length <= MAX_NAMES) return changes.join(", ");
  return `${changes.slice(0, MAX_NAMES).join(", ")} and ${changes.length - MAX_NAMES} more`;
}
