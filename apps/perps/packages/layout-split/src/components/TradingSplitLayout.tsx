/**
 * TradingSplitLayout - @uiw/react-split wrapper for trading layout.
 *
 * Ported from packages/trading-next/src/components/desktop/layout/splitLayout/.
 * Keeps all layout logic inside layout-split; trading-next only provides panels.
 */
import React, { forwardRef, HTMLAttributes, PropsWithChildren } from "react";
import Split, { SplitProps } from "@uiw/react-split";
import { cn } from "@paxeer-network/ui";

// ─── Split line bar ───────────────────────────────────────────────────────────

type SplitLineBarProps = Pick<SplitProps, "mode"> &
  HTMLAttributes<HTMLDivElement>;

/**
 * Styled drag handle for TradingSplitLayout.
 * Renders as the 12 gutter between panels (4 bar plus 4 margin each side); the 2px primary line shows only on hover/active/focus.
 */
const SplitLineBar: React.FC<SplitLineBarProps> = (props) => {
  const { onMouseDown, mode = "horizontal", className, ...rest } = props;
  /** When the split container adds the "disable" class token, make handle non-interactive. */
  const tokens = className?.split(/\s+/).filter(Boolean) ?? [];
  const disable = tokens.includes("disable");
  const filteredCls = tokens.filter((t) => t !== "disable").join(" ");

  return (
    <div
      {...rest}
      className={cn(
        filteredCls || undefined,
        "!oui-transition-none",
        "!oui-bg-transparent !oui-shadow-none",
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

// ─── TradingSplitLayout ───────────────────────────────────────────────────────

type TradingSplitLayoutProps = PropsWithChildren<SplitProps> & {
  /** Called with the pixel width/height string of the first panel on drag end. */
  onSizeChange?: (size: string) => void;
};

/**
 * Thin forwardRef wrapper around @uiw/react-split with a styled SplitLineBar.
 * API matches the internal splitLayout used in trading.ui.desktop.tsx.
 */
export const TradingSplitLayout = forwardRef<Split, TradingSplitLayoutProps>(
  (props, ref) => {
    const { onSizeChange, ...rest } = props;
    return (
      <Split
        ref={ref}
        {...rest}
        lineBar
        renderBar={(barProps) => (
          <SplitLineBar {...barProps} mode={props.mode} />
        )}
        onDragEnd={(_, width) => onSizeChange?.(`${width}`)}
      />
    );
  },
);

TradingSplitLayout.displayName = "TradingSplitLayout";
