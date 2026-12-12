import { resources, resourceTypes, type Resource } from "../../../../shared/board";
import type { ResourceCounts } from "../../../../shared/match";
import { ResourceCardStack } from "./ResourceCardStack";

export function ResourceCardPicker({ label, selected, pick, canPick, remove, removeDisabled, actionLabel = "Select" }: {
  label: string;
  selected: ResourceCounts;
  pick: (resource: Resource) => void;
  canPick: (resource: Resource) => boolean;
  remove?: (resource: Resource) => void;
  removeDisabled?: boolean;
  actionLabel?: string;
}) {
  return (
    <ul className="card-row resource-pick-options" aria-label={label}>
      {resourceTypes.map((resource) => {
        const { label: name } = resources[resource];
        const count = selected[resource] ?? 0;
        const removeOne = remove && count > 0 && !removeDisabled ? () => remove(resource) : undefined;
        return (
          <ResourceCardStack key={resource} resource={resource} count={count} stack={false}
            action={{ label: `${actionLabel} ${name}`, run: () => pick(resource), disabled: !canPick(resource),
              pressed: count > 0, onRightClick: removeOne }}
            controls={remove && (
              <button type="button" className="resource-remove-card" aria-label={`Remove one ${name} from ${label}`}
                disabled={!removeOne} onClick={removeOne}>−</button>
            )} />
        );
      })}
    </ul>
  );
}
