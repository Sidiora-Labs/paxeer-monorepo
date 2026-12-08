import React from "react";
import { tv, type VariantProps } from "tailwind-variants";
import { parseAngleProps } from "../helpers/parse-props";
import { BaseButton, BaseButtonProps } from "./base";

const iconButtonVariants = tv(
  {
    base: [
      "oui-button",
      "oui-inline-flex",
      "oui-items-center",
      "oui-justify-center",
      // Icon buttons are circles: 40 with a 20 icon under 1024px, 32 with a
      // 16 icon from 1024px.
      "oui-rounded-full",
      "oui-size-10",
      "xl:oui-size-8",
      "[&>svg]:oui-size-5",
      "xl:[&>svg]:oui-size-4",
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
        primary: [
          "oui-text-primary-darken",
          "hover:oui-text-primary-darken/80",
          "active:oui-text-primary-darken/70",
        ],
        secondary: [
          "oui-text-base-contrast-54",
          "hover:oui-text-base-contrast-80",
          "active:oui-text-base-contrast-70",
        ],
        success: [
          "oui-text-success",
          "hover:oui-text-success/80",
          "active:oui-text-success/70",
        ],
        buy: [
          "oui-text-success",
          "hover:oui-text-success/80",
          "active:oui-text-success/70",
        ],
        danger: [
          "oui-text-danger",
          "hover:oui-text-danger/80",
          "active:oui-text-danger/70",
        ],
        sell: [
          "oui-text-danger",
          "hover:oui-text-danger/80",
          "active:oui-text-danger/70",
        ],
        warning: [
          "oui-text-warning-darken",
          "hover:oui-text-warning-darken/80",
          "active:oui-text-warning-darken/70",
        ],
        gray: [
          "oui-text-base",
          "hover:oui-text-base/80",
          "active:oui-text-base/70",
        ],
        light: [
          "oui-text-base-static",
          "hover:oui-text-base-static-80",
          "active:oui-text-base-static-54",
        ],
      },
    },
    defaultVariants: {
      color: "secondary",
    },
  },
  {
    twMergeConfig: {
      prefix: "oui-",
      // Named sizes from the shared preset, so a caller's class of the same
      // group replaces the button's own (e.g. `oui-h-8` over `oui-h-control-md`).
      theme: {
        spacing: [
          "control-xs",
          "control-sm",
          "control-md",
          "control-lg",
          "control-xl",
          "row-book",
          "row-dense",
          "row-table",
          "row-setting",
          "gutter",
          "gutter-dense",
          "pane-gap",
          "panel-header",
          "toolbar",
        ],
        opacity: ["disabled"],
      },
    },
  },
);

interface IconButtonProps
  extends
    Omit<BaseButtonProps, "size" | "children">,
    VariantProps<typeof iconButtonVariants> {
  children: React.ReactElement;
  angle?: number;
  "data-testid"?: string;
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, color, angle, style, children, ...props }, ref) => {
    const angleStyle = parseAngleProps({ angle });
    // BaseButton requires size, but we don't apply size styles
    // Pass a default size that won't affect the icon size
    return (
      <BaseButton
        className={iconButtonVariants({
          color,
          className,
        })}
        size="md"
        ref={ref}
        style={{ ...style, ...angleStyle }}
        {...props}
      >
        {children}
      </BaseButton>
    );
  },
);
IconButton.displayName = "IconButton";

export { IconButton, iconButtonVariants };

export type { IconButtonProps };
