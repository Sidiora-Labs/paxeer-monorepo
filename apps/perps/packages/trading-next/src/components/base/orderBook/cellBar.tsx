import { FC, useMemo } from "react";
import { cn } from "@paxeer-network/ui";

export enum CellBarDirection {
  LEFT_TO_RIGHT,
  RIGHT_TO_LEFT,
}

interface CellBarProps {
  width: number;
  className?: string;
  direction?: CellBarDirection;
}

export const CellBar: FC<CellBarProps> = (props) => {
  const { direction = CellBarDirection.RIGHT_TO_LEFT } = props;
  const transform = useMemo(() => {
    const x = Math.max(props.width, 0);
    if (direction === CellBarDirection.LEFT_TO_RIGHT) {
      return { transform: `translateX(${x}%)` };
    }
    return { transform: `translateX(-${x}%)` };
  }, [props.width]);

  return (
    <div
      className={cn(
        "oui-pointer-events-none oui-absolute -oui-end-full oui-top-0 oui-h-full oui-w-full oui-rounded-none oui-transition-transform",
        // Parked past the physical right edge and mirrored (style below), so
        // the bar grows leftwards from the right edge by the computed share.
        direction === CellBarDirection.LEFT_TO_RIGHT &&
          "oui-left-full oui-right-auto",
        props.className,
      )}
      style={
        direction === CellBarDirection.LEFT_TO_RIGHT
          ? { ...transform, scale: "-1 1" }
          : transform
      }
    />
  );
};
