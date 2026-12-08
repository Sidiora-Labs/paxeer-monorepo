import React, { HTMLAttributes, useMemo } from "react";
import { SplitProps } from "@uiw/react-split";
import { cn } from "@paxeer-network/ui";

export type SplitLineBarProps = Pick<SplitProps, "mode"> &
  HTMLAttributes<HTMLDivElement>;

export const SplitLineBar: React.FC<SplitLineBarProps> = (props) => {
  const { onMouseDown, mode = "horizontal", ...rest } = props;

  const disable = useMemo(
    () => props.className?.split(" ").includes("disable"),
    [props.className],
  );

  const filterCls = useMemo(
    () => props.className?.split(" ").filter((cls) => cls !== "disable"),
    [props.className],
  );

  return (
    <div
      {...rest}
      className={cn(
        filterCls,
        "!oui-transition-none",
        "!oui-shadow-none !oui-bg-transparent",
        mode === "horizontal"
          ? "!oui-mx-1 !oui-w-1 !oui-min-w-1"
          : "!oui-my-1 !oui-h-1 !oui-min-h-1",
        disable && "oui-pointer-events-none",
      )}
    >
      <div
        onMouseDown={onMouseDown}
        className={cn(
          "!oui-transition-none",
          mode === "horizontal"
            ? "!oui-m-0 !oui-w-full after:!oui-w-0.5"
            : "!oui-m-0 !oui-h-full after:!oui-h-0.5",
          "after:!oui-bg-transparent after:!oui-shadow-none",
          "hover:after:!oui-bg-primary active:after:!oui-bg-primary focus:after:!oui-bg-primary",
        )}
      />
    </div>
  );
};
