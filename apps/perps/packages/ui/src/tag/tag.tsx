import { Slot } from "@radix-ui/react-slot";
import React, { HTMLAttributes } from "react";
import { tv, type VariantProps } from "tailwind-variants";
import {
  ComponentPropsWithout,
  RemovedProps,
} from "../helpers/component-props";

const tagVariants = tv({
  // 20 tall, radius 4, padding-x 6, 12/600; status colour at 12% fill.
  base: "tag oui-inline-flex oui-h-5 oui-shrink-0 oui-items-center oui-whitespace-nowrap oui-rounded-sm oui-px-1.5 oui-text-xs oui-font-semibold",
  variants: {
    color: {
      primary: "oui-bg-primary/[0.12] oui-text-primary",
      //   secondary: "tag-secondary",
      success: "oui-bg-success/[0.12] oui-text-success",
      warning: "oui-bg-warning/[0.12] oui-text-warning",
      danger: "oui-bg-danger/[0.12] oui-text-danger",
      //   info: "tag-info",
    },
    // size: {
    //   sm: "tag-sm",
    //   md: "tag-md",
    //   lg: "tag-lg",
    // },
  },
});

interface TagProps
  extends
    ComponentPropsWithout<"div", RemovedProps>,
    VariantProps<typeof tagVariants> {
  asChild?: boolean;
  tag?: "span" | "div";
}

const Tag = React.forwardRef<HTMLDivElement, TagProps>((props, ref) => {
  const { asChild, className, tag = "span", ...rest } = props;
  const Comp = asChild ? Slot : tag;
  return <Comp ref={ref} className={className} {...rest} />;
});

export { Tag, tagVariants };
export type { TagProps };
