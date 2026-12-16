import React from "react";
import { cnBase, type VariantProps } from "tailwind-variants";
import type { ComponentPropsWithout } from "../helpers/component-props";
import { decorationVariants } from "../layout/decoration";
import { tv } from "../utils/tv";

const cardVariants = tv({
  base: [
    "oui-card-root",
    "oui-card",
    "oui-rounded",
    "oui-border",
    "oui-border-line",
    "oui-text-base-contrast",
    // Padding 24, 16 below the 1024 breakpoint. Carried by a custom property so
    // a padding class passed by the caller still replaces it at every width.
    "oui-p-[var(--oui-card-padding,theme(spacing.gutter))]",
    "max-xl:[--oui-card-padding:theme(spacing.gutter-dense)]",
  ],

  variants: {
    ...decorationVariants.variants,
  },
  defaultVariants: {
    intensity: 900,
  },
});

export type BaseCardProps = ComponentPropsWithout<"div", "color" | "title"> &
  VariantProps<typeof cardVariants>;

const CardBase = React.forwardRef<HTMLDivElement, BaseCardProps>(
  ({ className, intensity, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cardVariants({ intensity, className })}
        {...props}
      >
        {children}
      </div>
    );
  },
);

CardBase.displayName = "CardBase";

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    className={cnBase(
      "oui-card-header oui-flex oui-flex-col oui-gap-1",
      className,
    )}
    {...props}
  >
    {children}
  </div>
));
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, children, ...props }, ref) => (
  <h3
    ref={ref}
    className={cnBase(
      "oui-card-header-title oui-text-base oui-font-semibold oui-text-base-contrast",
      className,
    )}
    {...props}
  >
    {children}
  </h3>
));

CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, children, ...props }, ref) => (
  <p
    ref={ref}
    className={cnBase("oui-text-sm oui-text-base-contrast-54", className)}
    {...props}
  >
    {children}
  </p>
));

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    className={cnBase("oui-card-content oui-pt-4", className)}
    {...props}
  >
    {children}
  </div>
));

CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => (
  <div ref={ref} className={className} {...props}>
    {children}
  </div>
));

CardFooter.displayName = "CardFooter";

export {
  CardBase,
  CardHeader,
  CardFooter,
  CardTitle,
  CardDescription,
  CardContent,
  cardVariants,
};
