import { cardKinds, cardTypes, type Card } from "../../../../shared/cards";
import type { CardCounts } from "../../../../shared/match";
import { ResourceCardStack } from "./ResourceCardStack";

export function ResourceCardPicker({ types = cardTypes, label, selected, pick, canPick, remove, removeDisabled, actionLabel = "Select", animationTarget }: {
  types?: readonly Card[];
  label: string;
  selected: CardCounts;
  pick: (resource: Card) => void;
  canPick: (resource: Card) => boolean;
  remove?: (resource: Card) => void;
  removeDisabled?: boolean;
  actionLabel?: string;
  animationTarget?: (resource: Card) => string;
}) {
  return (
    <ul className="card-row resource-pick-options" aria-label={label}>
      {types.map((resource) => {
        const { label: name } = cardKinds[resource];
        const count = selected[resource] ?? 0;
        const removeOne = remove && count > 0 && !removeDisabled ? () => remove(resource) : undefined;
        return (
          <ResourceCardStack key={resource} resource={resource} count={count} scoreboardTooltip={false}
            animationTarget={animationTarget?.(resource)}
            action={{ label: `${actionLabel} ${name}`, run: () => pick(resource), disabled: !canPick(resource),
              pressed: count > 0, onRightClick: removeOne }}
            controls={remove && (
              <button type="button" className="resource-remove-card" aria-label={`Remove one ${name} from ${label}`}
                data-selected={count > 0} disabled={!removeOne} onClick={removeOne}>−</button>
            )} />
        );
      })}
    </ul>
  );
}
