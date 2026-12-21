import type { Building } from "../../../../shared/match";
import "./building-icon.css";

export function BuildingIcon({ kind }: { kind: Building["kind"] }) {
  return <span className={`building-icon building-icon--${kind}`} aria-hidden="true" />;
}
