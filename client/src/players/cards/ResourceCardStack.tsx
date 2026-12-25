import { cardKinds, type Card } from "../../../../shared/cards";
import { cardIconUrls } from "./cardArtwork";
import { CardStack, type CardStackProps } from "./CardStack";

type ResourceCardStackProps = Omit<CardStackProps, "label" | "color" | "children"> & {
  resource: Card;
  iconAlt?: string;
};

export function ResourceCardStack({ resource, iconAlt = "", ...props }: ResourceCardStackProps) {
  const { label, color } = cardKinds[resource];
  return (
    <CardStack scoreboardTooltip {...props} label={label} color={color}>
      <img src={cardIconUrls[resource]} alt={iconAlt} />
    </CardStack>
  );
}
