import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { type VariantProps } from "tailwind-variants";
import { CaretDownIcon, CaretUpIcon } from "../icon";
import { tv } from "../utils/tv";

const selectVariants = tv(
  {
    slots: {
      trigger: [
        "oui-flex",
        "oui-group",
        "oui-w-full",
        "oui-items-center",
        "oui-justify-between",
        "oui-whitespace-nowrap",
        "oui-rounded",
        "oui-px-3",
        "oui-gap-x-2",
        "oui-text-base-contrast",
        "placeholder:oui-text-base-contrast-36",
        "focus:oui-outline-none",
        "disabled:oui-cursor-not-allowed",
        "disabled:oui-opacity-disabled",
        "[&>span]:oui-line-clamp-1",
      ],
      scrollUpButton:
        "oui-flex oui-cursor-default oui-items-center oui-justify-center oui-py-1",
      scrollDownButton:
        "oui-flex oui-cursor-default oui-items-center oui-justify-center oui-py-1",
      // Dropdown panel: radius 8, raised surface, hairline border, shadow 1.
      content: [
        "oui-relative",
        "oui-z-50",
        "oui-max-h-96",
        // "oui-min-w-[8rem]",
        "oui-overflow-hidden",
        "oui-rounded",
        "oui-bg-base-8",
        "oui-border",
        "oui-border-line",
        "oui-text-base-contrast",
        // "oui-bg-popover",
        // "oui-text-popover-foreground",
        "oui-shadow",
        "data-[state=open]:oui-animate-in",
        "data-[state=closed]:aoui-nimate-out",
        "data-[state=closed]:oui-fade-out-0",
        "data-[state=open]:oui-fade-in-0",
        "data-[state=closed]:oui-zoom-out-95",
        "data-[state=open]:oui-zoom-in-95",
        "data-[side=bottom]:oui-slide-in-from-top-2",
        "data-[side=left]:oui-slide-in-from-right-2",
        "data-[side=right]:oui-slide-in-from-left-2",
        "data-[side=top]:oui-slide-in-from-bottom-2",
      ],
      viewport: ["oui-py-2"],
      label:
        "oui-px-3 oui-py-2 oui-text-xs oui-font-semibold oui-text-base-contrast-54",
      // Option rows: 64 tall on phones, 40 from 1024px; 14/400; the selected
      // row carries a 16 check 12 from the end.
      item: [
        "oui-option-item",
        "oui-relative",
        "oui-flex",
        // "oui-w-full",
        "oui-cursor-default",
        "oui-select-none",
        "oui-items-center",
        "oui-h-16",
        "xl:oui-h-10",
        "oui-ps-3",
        "oui-pe-10",
        "oui-text-sm",
        "oui-font-normal",
        "oui-text-base-contrast-80",
        "oui-outline-none",
        "hover:oui-bg-base-5",
        "focus:oui-bg-base-5",
        "data-[state=checked]:oui-text-base-contrast",
        // 16 check, 12 from the end, drawn on the selected row.
        "data-[state=checked]:after:oui-absolute",
        "data-[state=checked]:after:oui-end-4",
        "data-[state=checked]:after:oui-top-1/2",
        "data-[state=checked]:after:oui-h-3",
        "data-[state=checked]:after:oui-w-2",
        "data-[state=checked]:after:-oui-translate-y-2/3",
        "data-[state=checked]:after:oui-rotate-45",
        "data-[state=checked]:after:oui-border-b-2",
        "data-[state=checked]:after:oui-border-r-2",
        "data-[state=checked]:after:oui-border-base-contrast",
        "data-[disabled]:oui-pointer-events-none",
        "data-[disabled]:oui-opacity-disabled",
      ],
      separator: "oui-my-2 oui-h-px oui-bg-line",
      // Trigger chevron: 16 in the field, 12 in the chip; 54% contrast.
      icon: ["oui-shrink-0", "oui-text-base-contrast-54"],
    },
    variants: {
      variant: {
        // Field: the input's geometry (radius 8, 1px hairline border).
        outlined: {
          trigger: [
            "oui-border oui-border-line-12 oui-bg-base-6",
            "[[data-oui-theme=light]_&]:oui-bg-base-10",
            "oui-font-normal",
            "focus-visible:oui-border-primary",
            "data-[state=open]:oui-border-primary",
            // Focus and open read as a 2px primary border, as the input: the
            // border plus a 1px outline on it.
            "focus-visible:oui-outline",
            "focus-visible:oui-outline-1",
            "focus-visible:oui-outline-offset-0",
            "focus-visible:oui-outline-primary",
            "data-[state=open]:oui-outline",
            "data-[state=open]:oui-outline-1",
            "data-[state=open]:oui-outline-offset-0",
            "data-[state=open]:oui-outline-primary",
          ],
        },
        // Dropdown chip: pill, control fill, 600 label, chevron 8 after it.
        contained: {
          trigger: [
            "oui-bg-base-6 oui-rounded-full oui-font-semibold",
            "oui-justify-center",
          ],
        },
        text: {
          trigger: ["oui-px-0 oui-font-semibold oui-text-base-contrast-54"],
        },
        // text
      },
      position: {
        popper: {
          content: [
            "data-[side=bottom]:oui-translate-y-1",
            "data-[side=left]:-oui-translate-x-1",
            "data-[side=right]:oui-translate-x-1",
            "data-[side=top]:-oui-translate-y-1",
          ],
          viewport:
            "oui-h-[var(--radix-select-trigger-height)] oui-w-full oui-min-w-[var(--radix-select-trigger-width)]",
        },
        "item-aligned": {
          content: "",
          viewport: "",
        },
      },
      // Heights as the input: 24 / 32 / 40 / 48 / 56.
      size: {
        xs: {
          trigger: ["oui-h-control-xs", "oui-text-xs", "oui-px-2"],
          icon: ["oui-w-3", "oui-h-3"],
        },
        sm: {
          trigger: ["oui-h-control-sm", "oui-text-sm"],
          icon: ["oui-w-4", "oui-h-4"],
        },
        md: {
          trigger: ["oui-h-control-md", "oui-text-sm"],
          icon: ["oui-w-4", "oui-h-4"],
        },
        lg: {
          trigger: ["oui-h-control-lg", "oui-text-base", "oui-px-4"],
          icon: ["oui-w-4", "oui-h-4"],
        },
        xl: {
          trigger: ["oui-h-control-xl", "oui-text-base", "oui-px-4"],
          icon: ["oui-w-4", "oui-h-4"],
        },
      },
      error: {
        true: {
          trigger: [
            "oui-border-danger",
            "data-[state=open]:oui-border-danger",
            "focus-visible:oui-outline-danger",
            "data-[state=open]:oui-outline-danger",
          ],
        },
      },
    },
    compoundVariants: [
      // The chip is 36 tall on phones and 32 from 1024px.
      {
        variant: "contained",
        size: "sm",
        class: { trigger: "oui-h-9 xl:oui-h-control-sm" },
      },
      // The chip's chevron is 12.
      {
        variant: "contained",
        class: { icon: ["oui-w-3", "oui-h-3"] },
      },
    ],
    defaultVariants: {
      size: "lg",
      variant: "outlined",
    },
  },
  {
    responsiveVariants: ["md", "lg"],
  },
);

const SelectRoot = SelectPrimitive.Root;

const SelectGroup = SelectPrimitive.Group;

const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> &
    VariantProps<typeof selectVariants> & {
      showCaret?: boolean;
    }
>(
  (
    {
      className,
      children,
      size,
      error,
      variant,
      asChild,
      showCaret = true,
      ...props
    },
    ref,
  ) => {
    const { trigger } = selectVariants({ size, error, variant });
    if (asChild) {
      return (
        <SelectPrimitive.Trigger
          ref={ref}
          className={trigger({ className })}
          asChild={asChild}
          {...props}
        >
          {children}
        </SelectPrimitive.Trigger>
      );
    }
    return (
      <SelectPrimitive.Trigger
        ref={ref}
        className={trigger({ className })}
        asChild={asChild}
        {...props}
      >
        {children}

        <>
          {showCaret && (
            <SelectPrimitive.Icon
              asChild
              className="oui-transition-transform group-data-[state=open]:oui-rotate-180 group-data-[state=closed]:oui-rotate-0"
            >
              <CaretDownIcon
                size={16}
                className={selectVariants({ size, variant }).icon()}
                opacity={1}
              />
            </SelectPrimitive.Icon>
          )}
        </>
      </SelectPrimitive.Trigger>
    );
  },
);
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => {
  const { scrollUpButton } = selectVariants();
  return (
    <SelectPrimitive.ScrollUpButton
      ref={ref}
      className={scrollUpButton({ className })}
      {...props}
    >
      <CaretUpIcon size={16} color={"white"} />
    </SelectPrimitive.ScrollUpButton>
  );
});
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => {
  const { scrollDownButton } = selectVariants();
  return (
    <SelectPrimitive.ScrollDownButton
      ref={ref}
      className={scrollDownButton({ className })}
      {...props}
    >
      <CaretDownIcon size={16} color={"white"} />
    </SelectPrimitive.ScrollDownButton>
  );
});
SelectScrollDownButton.displayName =
  SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => {
  const { content, viewport } = selectVariants({ position, className });
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        className={content({ className })}
        position={position}
        {...props}
      >
        {/* <SelectScrollUpButton /> */}
        <SelectPrimitive.Viewport className={viewport()}>
          {children}
        </SelectPrimitive.Viewport>
        {/* <SelectScrollDownButton /> */}
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => {
  const { label } = selectVariants();
  return (
    <SelectPrimitive.Label
      ref={ref}
      className={label({ className })}
      {...props}
    />
  );
});
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
    size?: VariantProps<typeof selectVariants>["size"];
  }
>(({ className, children, size, ...props }, ref) => {
  const { item } = selectVariants({ size });
  return (
    <SelectPrimitive.Item ref={ref} className={item({ className })} {...props}>
      {/* <span className="oui-absolute oui-end-2 oui-flex vh-3.5 oui-w-3.5 oui-items-center oui-justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon size={16} />
        </SelectPrimitive.ItemIndicator>
      </span> */}
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
});
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => {
  const { separator } = selectVariants();
  return (
    <SelectPrimitive.Separator
      ref={ref}
      className={separator({ className })}
      {...props}
    />
  );
});
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
  //   Select: ,
  SelectRoot,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
  selectVariants,
};
