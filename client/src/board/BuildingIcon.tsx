import "./building-icon.css";

export function BuildingIcon({ kind }: { kind: "settlement" | "city" }) {
  return (
    <span className={`building-icon building-icon--${kind}`} aria-hidden="true">
      {kind === "settlement" && <span className="settlement-gable" />}
    </span>
  );
}
