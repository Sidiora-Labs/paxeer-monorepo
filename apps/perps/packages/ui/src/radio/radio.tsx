import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { tv } from "tailwind-variants";
import { CheckIcon } from "../icon/check";

/**
 * Radio item: circle 16px on desktop, 20px under 1024px, 1.5px secondary
 * border; checked = primary ring around a 6px primary dot. The indicator
 * glyph's path is hidden so its box alone draws the dot.
 */
const radioVariants = tv({
  slots: {
    group: "oui-grid oui-gap-2",
    item: [
      "oui-radio-item",
      "oui-aspect-square",
      "oui-h-5",
      "oui-w-5",
      "xl:oui-h-4",
      "xl:oui-w-4",
      "oui-rounded-full",
      "oui-border-[1.5px]",
      "oui-border-base-contrast-36",
      "data-[state=checked]:oui-border-primary",
      "oui-text-primary",
      "oui-transition-colors",
      "focus:oui-outline-none",
      "focus-visible:oui-ring-2",
      "focus-visible:oui-ring-primary",
      "focus-visible:oui-ring-offset-2",
      "focus-visible:oui-ring-offset-base-10",
      "disabled:oui-cursor-not-allowed",
      "disabled:oui-opacity-disabled",
    ],
  },
});

const RadioGroup = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(({ className, ...props }, ref) => {
  const { group } = radioVariants({
    className,
  });
  return <RadioGroupPrimitive.Root className={group()} {...props} ref={ref} />;
});
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName;

const RadioGroupItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(({ className, ...props }, ref) => {
  const { item } = radioVariants({
    className,
  });
  return (
    <RadioGroupPrimitive.Item ref={ref} className={item()} {...props}>
      <RadioGroupPrimitive.Indicator className="oui-flex oui-h-full oui-w-full oui-items-center oui-justify-center">
        <CheckIcon className="oui-block oui-h-1.5 oui-w-1.5 oui-rounded-full oui-bg-primary [&>path]:oui-hidden" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
});
RadioGroupItem.displayName = RadioGroupPrimitive.Item.displayName;

export { RadioGroup, RadioGroupItem };
