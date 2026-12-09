import React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { tv, type VariantProps } from "tailwind-variants";
import { cue } from "../feel";

/**
 * Pill switch: 40 x 24 on desktop, 52 x 32 under 1024px; the thumb is the
 * track height minus 4 and sits 2px from the ends. On: primary track with a
 * page-colour thumb. Off: base-1 track with a white thumb.
 */
const switchVariants = tv({
  slots: {
    root: [
      "oui-switch",
      "oui-peer",
      "oui-inline-flex",
      "oui-h-8",
      "oui-w-[52px]",
      "xl:oui-h-6",
      "xl:oui-w-10",
      // A smaller size passed by a caller cannot squash the track.
      "oui-min-h-8",
      "oui-min-w-[52px]",
      "xl:oui-min-h-6",
      "xl:oui-min-w-10",
      "oui-shrink-0",
      "oui-cursor-pointer",
      "oui-items-center",
      "oui-rounded-full",
      "oui-border-transparent",
      "oui-transition-colors",
      "focus-visible:oui-outline-none",
      "focus-visible:oui-ring-2",
      "focus-visible:oui-ring-primary",
      "focus-visible:oui-ring-offset-2",
      "focus-visible:oui-ring-offset-base-10",
      "disabled:oui-cursor-not-allowed",
      "disabled:oui-opacity-disabled",
      "data-[state=checked]:oui-bg-primary",
      "data-[state=unchecked]:oui-bg-base-1",
    ],
    thumb: [
      "oui-pointer-events-none",
      "oui-block",
      "oui-h-7",
      "oui-w-7",
      "xl:oui-h-5",
      "xl:oui-w-5",
      "oui-rounded-full",
      "oui-shadow-sm",
      "oui-ring-0",
      "oui-transition-transform",
      "data-[state=unchecked]:oui-bg-base-static",
      "data-[state=checked]:oui-bg-base-10",
      "data-[state=checked]:oui-translate-x-[22px]",
      "xl:data-[state=checked]:oui-translate-x-[18px]",
      "data-[state=unchecked]:oui-translate-x-0.5",
    ],
  },
  variants: {
    color: {
      primary: {
        root: [
          "data-[state=checked]:oui-bg-primary",
          "data-[state=unchecked]:oui-bg-base-1",
        ],
      },
      success: {
        root: [
          "data-[state=checked]:oui-bg-success",
          "data-[state=unchecked]:oui-bg-success",
        ],
      },
      danger: {
        root: [
          "data-[state=checked]:oui-bg-danger",
          "data-[state=unchecked]:oui-bg-danger",
        ],
      },
      warning: {
        root: [
          "data-[state=checked]:oui-bg-warning-darken",
          "data-[state=unchecked]:oui-bg-warning-darken",
        ],
      },
    },
  },
  defaultVariants: {
    color: "primary",
  },
});

interface SwitchProps
  extends
    VariantProps<typeof switchVariants>,
    Omit<
      React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>,
      "color"
    > {}

/**
 * Renders with `dir="ltr"` on the root so thumb `translateX` matches the track under `html[dir="rtl"]`
 * (RTL reverses flex main-start for `inline-flex`; CSS transforms do not mirror with `direction`).
 */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  SwitchProps
>(({ className, color, onCheckedChange, ...props }, ref) => {
  const { root, thumb } = switchVariants({
    className,
    color,
  });

  return (
    <SwitchPrimitives.Root
      className={root({ className })}
      {...props}
      // called only when a person flips it (never for a disabled switch or a
      // `checked` set by code); the cue follows the switch's own handler, and a
      // held switch with no handler (nothing changes) stays silent
      onCheckedChange={(checked) => {
        onCheckedChange?.(checked);
        if (onCheckedChange || props.checked === undefined) {
          cue(checked ? "toggle-on" : "toggle-off");
        }
      }}
      ref={ref}
      dir="ltr"
    >
      <SwitchPrimitives.Thumb className={thumb()} />
    </SwitchPrimitives.Root>
  );
});
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
