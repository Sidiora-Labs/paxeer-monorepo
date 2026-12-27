import React from "react";
import { BrandMark, type BaseIconProps } from "@paxeer-network/ui";

export const PaxeerNetworkTextIcon = React.forwardRef<
  SVGSVGElement,
  BaseIconProps
>((props, ref) => <BrandMark variant="wordmark" ref={ref} {...props} />);
