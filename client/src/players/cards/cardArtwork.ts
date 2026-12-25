import type { Card } from "../../../../shared/cards";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";

// The picture on each card a hand can hold. Resource cards share their tile's icon.
export const cardIconUrls: Record<Card, string> = terrainIconUrls;
