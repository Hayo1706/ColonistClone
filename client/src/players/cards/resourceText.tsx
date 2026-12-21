import type { ReactNode } from "react";
import { resourceTypes, type Resource } from "../../../../shared/board";
import { InlineResourceCard } from "./InlineResourceCard";

const resourceCountPattern = new RegExp(`\\b(\\d+) (${resourceTypes.join("|")})\\b`, "g");

// Shows each "2 brick" in a text as the count and a small resource card.
export function resourceText(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(resourceCountPattern)) {
    const [phrase, count, resource] = match;
    parts.push(text.slice(offset, match.index));
    parts.push(
      <span key={match.index} className="inline-resource-count">
        {count} <InlineResourceCard resource={resource as Resource} />
      </span>,
    );
    offset = match.index + phrase.length;
  }
  parts.push(text.slice(offset));
  return parts;
}
