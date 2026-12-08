import { cn } from "@paxeer-network/ui";

export type OrderInputStackPosition = "top" | "middle" | "bottom";

// Every stacked field keeps its own radius 8 corners, whatever its position.
export function stackedOrderInputRoundedCn(position: OrderInputStackPosition) {
  return cn(
    "!oui-rounded",
    position === "top" && "!oui-rounded",
    position === "bottom" && "!oui-rounded",
  );
}
