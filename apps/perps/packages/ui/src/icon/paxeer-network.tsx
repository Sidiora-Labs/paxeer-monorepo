import React, { forwardRef, type SVGProps } from "react";
import type { BaseIconProps } from "./baseIcon";

type MarkProps = SVGProps<SVGSVGElement> & {
  variant?: "logo" | "wordmark" | "symbol";
};

// The theme and available width select just one background resource before paint.
export const BrandMark = forwardRef<SVGSVGElement, MarkProps>(
  ({ variant = "symbol", ...props }, ref) => (
    <svg
      ref={ref}
      role="img"
      aria-label="xTrades"
      data-brand={variant}
      {...props}
    />
  ),
);
BrandMark.displayName = "BrandMark";

export const PaxeerNetworkIcon = ({ size = 32, ...props }: BaseIconProps) => (
  <BrandMark width={size} height={size} {...props} />
);
