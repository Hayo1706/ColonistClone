import { resources, resourceTypes, type Resource } from "../../../shared/board";
import type { ResourceCounts } from "../../../shared/match";
import { terrainIconUrls } from "../board/tileArtwork";
import { CardStack } from "./CardStack";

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
        const { label: name, color } = resources[resource];
        const count = selected[resource] ?? 0;
        const removeOne = remove && count > 0 && !removeDisabled ? () => remove(resource) : undefined;
        return (
          <CardStack key={resource} label={name} color={color} count={count} stack={false}
            action={{ label: `${actionLabel} ${name}`, run: () => pick(resource), disabled: !canPick(resource),
              pressed: count > 0, onRightClick: removeOne }}
            controls={remove && (
              <button type="button" className="resource-remove-card" aria-label={`Remove one ${name} from ${label}`}
                disabled={!removeOne} onClick={removeOne}>−</button>
            )}>
            <img src={terrainIconUrls[resource]} alt="" />
          </CardStack>
        );
      })}
    </ul>
  );
}
