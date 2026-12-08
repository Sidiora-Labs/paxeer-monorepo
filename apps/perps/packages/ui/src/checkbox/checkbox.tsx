import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { tv, cnBase } from "tailwind-variants";

/**
 * 16px on desktop, 20px under 1024px. Checkbox: radius 4, 1.5px secondary
 * border; checked = primary fill with the check cut out. Radio: circle with
 * the same border; checked = primary ring around a 6px primary dot.
 */
const checkboxVariants = tv({
  base: [
    "oui-peer",
    "oui-h-5",
    "oui-w-5",
    "xl:oui-h-4",
    "xl:oui-w-4",
    "oui-shrink-0",
    "oui-rounded-sm",
    "oui-border-[1.5px]",
    "oui-border-base-contrast-36",
    "oui-transition-colors",
    "focus-visible:oui-outline-none",
    "focus-visible:oui-ring-2",
    "focus-visible:oui-ring-primary",
    "focus-visible:oui-ring-offset-2",
    "focus-visible:oui-ring-offset-base-10",
    "disabled:oui-cursor-not-allowed",
    "disabled:oui-opacity-disabled",
  ],
  variants: {
    color: {
      primary: "data-[state=checked]:oui-text-primary",
      white: "data-[state=checked]:oui-text-primary",
    },
    variant: {
      checkBox: "data-[state=checked]:oui-border-none",
      radio: [
        "oui-rounded-full",
        "data-[state=checked]:oui-border-primary",
        "data-[state=checked]:oui-bg-transparent",
      ],
    },
  },
  defaultVariants: {
    color: "white",
  },
});

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & {
    size?: number;
    indicatorClassName?: string;
    color?: "primary" | "white";
    variant?: "checkBox" | "radio";
  }
>(({ className, color = "white", variant = "checkBox", ...props }, ref) => {
  return (
    <CheckboxPrimitive.Root
      ref={ref}
      className={checkboxVariants({ color, className, variant })}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className={cnBase(
          "oui-flex oui-h-full oui-w-full oui-items-center oui-justify-center oui-text-current",
          props.indicatorClassName,
        )}
      >
        {variant === "checkBox" ? (
          <CheckboxIcon
            className={cnBase(
              "oui-h-full oui-w-full [&>path]:[fill-opacity:1]",
              color === "primary" ? "oui-text-primary" : "oui-text-primary",
            )}
          />
        ) : (
          <div
            className={cnBase(
              "oui-h-1.5 oui-w-1.5 oui-rounded-full",
              color === "primary" ? "oui-bg-primary" : "oui-bg-primary",
            )}
          />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
});
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };

export const CheckboxIcon: React.FC<React.SVGProps<SVGSVGElement>> = (
  props,
) => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 12 12"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M3.078.71A2.333 2.333 0 0 0 .745 3.041v5.834a2.333 2.333 0 0 0 2.333 2.333H8.91a2.333 2.333 0 0 0 2.334-2.333V3.042A2.333 2.333 0 0 0 8.91.71zm5.83 2.555a.7.7 0 0 1 .488-.182c.174 0 .355.056.488.182a.643.643 0 0 1 0 .93L5.129 8.728a.723.723 0 0 1-.975 0L2.115 6.785a.644.644 0 0 1 0-.93.724.724 0 0 1 .977 0l1.55 1.476z"
      fillOpacity=".8"
    />
  </svg>
);
