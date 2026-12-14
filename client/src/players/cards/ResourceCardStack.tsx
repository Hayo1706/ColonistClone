import { resources, type Resource } from "../../../../shared/board";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";
import { CardStack, type CardStackProps } from "./CardStack";

type ResourceCardStackProps = Omit<CardStackProps, "label" | "color" | "children"> & {
  resource: Resource;
  iconAlt?: string;
};

export function ResourceCardStack({ resource, iconAlt = "", ...props }: ResourceCardStackProps) {
  const { label, color } = resources[resource];
  return (
    <CardStack scoreboardTooltip {...props} label={label} color={color}>
      <img src={terrainIconUrls[resource]} alt={iconAlt} />
    </CardStack>
  );
}
