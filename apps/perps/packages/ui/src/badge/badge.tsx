import { VariantProps } from "tailwind-variants";
import { tv } from "../utils/tv";
import {
  ComponentPropsWithout,
  RemovedProps,
} from "../helpers/component-props";

const badgeVariants = tv({
  base: "oui-inline-flex oui-shrink-0 oui-items-center oui-justify-center oui-whitespace-nowrap oui-rounded-sm oui-font-semibold oui-transition-colors",

  variants: {
    variant: {
      contained: "",
      // outlined: "oui-border",
      text: "",
    },
    color: {
      primary: "",
      primaryLight: "",
      secondary: "",
      danger: "",
      buy: "",
      success: "",
      warning: "",
      sell: "",
      neutral: "",
      leverage: "",
    },
    size: {
      // 18 tall: 11/16 type plus 1px block padding.
      "2xs": "oui-px-1.5 oui-py-px oui-text-2xs",
      // 20 tall, padding-x 6, 12/600.
      xs: "oui-h-5 oui-px-1.5 oui-text-xs",
      sm: "oui-h-5 oui-px-1.5 oui-text-xs",
      md: "oui-h-5 oui-px-1.5 oui-text-xs",
      lg: "oui-h-control-xs oui-px-2 oui-text-sm",
      // xl: "oui-px-4 oui-py-1.5 oui-text-sm",
    },
    // dot:{
    //   true: "oui-w-2 oui-h-2 oui-rounded-full",
    //   false: ""
    // }
  },
  compoundVariants: [
    {
      variant: "contained",
      color: "primary",
      className: ["oui-bg-primary/[0.12]", "oui-text-primary"],
    },
    {
      variant: "contained",
      color: "primaryLight",
      className: ["oui-bg-primary-light/[0.12]", "oui-text-primary-light"],
    },
    {
      variant: "contained",
      color: "danger",
      className: ["oui-bg-danger/[0.12]", "oui-text-danger"],
    },
    {
      variant: "contained",
      color: "sell",
      className: ["oui-bg-danger/[0.12]", "oui-text-danger"],
    },
    {
      variant: "contained",
      color: "success",
      className: ["oui-bg-success/[0.12]", "oui-text-success"],
    },
    {
      variant: "contained",
      color: "buy",
      className: ["oui-bg-success/[0.12]", "oui-text-success"],
    },
    {
      variant: "contained",
      color: "warning",
      className: ["oui-bg-warning/[0.12]", "oui-text-warning"],
    },
    {
      variant: "contained",
      color: "neutral",
      className: ["oui-bg-base-contrast-12", "oui-text-base-contrast-54"],
    },
    {
      variant: "contained",
      color: "leverage",
      className: ["oui-bg-base-5", "oui-text-base-contrast-80"],
    },
    {
      variant: "text",
      color: "primary",
      className: ["oui-text-primary"],
    },
    {
      variant: "text",
      color: "danger",
      className: ["oui-text-danger"],
    },
    {
      variant: "text",
      color: "success",
      className: ["oui-text-success"],
    },
    {
      variant: "text",
      color: "warning",
      className: ["oui-text-warning"],
    },
    {
      variant: "text",
      color: "neutral",
      className: ["oui-text-base-contrast-54"],
    },
  ],
  defaultVariants: {
    variant: "contained",
    color: "primary",
    size: "md",
  },
});

export interface BadgeProps
  extends
    ComponentPropsWithout<"div", RemovedProps>,
    VariantProps<typeof badgeVariants> {
  // dot?: boolean;
}

function Badge({ className, variant, color, size, ...props }: BadgeProps) {
  return (
    <div
      className={badgeVariants({ variant, className, color, size })}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
