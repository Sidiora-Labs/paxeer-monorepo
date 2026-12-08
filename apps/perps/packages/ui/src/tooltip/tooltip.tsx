import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { TooltipContentProps } from "@radix-ui/react-tooltip";
import { cn } from "tailwind-variants";
import { tv } from "../utils/tv";

// import { cn } from "..";

const TooltipProvider = TooltipPrimitive.Provider;

// const Tooltip = TooltipPrimitive.Root;
const TooltipRoot = TooltipPrimitive.Root;

const TooltipTrigger = TooltipPrimitive.Trigger;

// const TooltipArrow = TooltipPrimitive.Arrow;

const TooltipPortal = TooltipPrimitive.Portal;

const tooltipVariants = tv({
  base: [
    "oui-z-50",
    "oui-overflow-hidden",
    "oui-rounded",
    // 260 on the 4px spacing scale.
    "oui-max-w-[calc(theme(spacing.1)*65)]",
    "oui-bg-base-6",
    "oui-px-3",
    "oui-py-2",
    "oui-text-xs",
    "oui-font-normal",
    "oui-text-base-contrast",
    "oui-shadow",
    // Light theme: inverted (dark fill, white text). The foreground and line
    // roles are flipped inside the tooltip so nested contrast text and
    // dividers stay readable on the dark fill.
    "[[data-oui-theme=light]_&]:oui-bg-base-static-contrast",
    "[[data-oui-theme=light]_&]:[--oui-color-base-foreground:var(--oui-color-base-static)]",
    "[[data-oui-theme=light]_&]:[--oui-color-line:var(--oui-color-base-static)]",
    "oui-animate-in",
    "oui-fade-in-0",
    "oui-zoom-in-95",
    "data-[state=closed]:oui-animate-out",
    "data-[state=closed]:oui-fade-out-0",
    "data-[state=closed]:oui-zoom-out-95",
    "data-[side=bottom]:oui-slide-in-from-top-2",
    "data-[side=left]:oui-slide-in-from-right-2",
    "data-[side=right]:oui-slide-in-from-left-2",
    "data-[side=top]:oui-slide-in-from-bottom-2",
  ],
});

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 4, ...props }, ref) => {
  return (
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={tooltipVariants({
        className,
      })}
      {...props}
    />
  );
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

const TooltipArrow = (props: {
  className?: string;
  style?: React.CSSProperties;
}) => {
  const { className, ...arrowProps } = props;
  return (
    <TooltipPrimitive.Arrow
      width={16}
      height={8}
      {...arrowProps}
      className={cn(
        "oui-fill-base-6 [[data-oui-theme=light]_&]:oui-fill-base-static-contrast",
        className,
      )({
        twMerge: true,
      })}
    />
  );
};

export type TooltipProps = Omit<
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Root> &
    React.ComponentPropsWithoutRef<typeof TooltipContent>,
  "content" | "title"
> & {
  title?: React.ReactNode;
  className?: string;
  content?: React.ReactNode;
  arrow?: TooltipPrimitive.TooltipArrowProps;
};

const Tooltip = React.forwardRef<
  React.ElementRef<typeof TooltipContent>,
  TooltipProps
>((originalProps, ref) => {
  const {
    children,
    content,
    defaultOpen,
    open,
    onOpenChange,
    delayDuration,
    disableHoverableContent,
    arrow,
    ...props
  } = originalProps;
  const { className, ...arrowProps } = arrow || {};
  return (
    <TooltipPrimitive.Root
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      delayDuration={delayDuration}
      disableHoverableContent={disableHoverableContent}
    >
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPortal>
        <TooltipContent ref={ref} {...(props as React.ComponentPropsWithoutRef<typeof TooltipContent>)}>
          {content}
          <TooltipArrow {...arrow} />
        </TooltipContent>
      </TooltipPortal>
    </TooltipPrimitive.Root>
  );
});

Tooltip.displayName = "Tooltip";

export {
  Tooltip,
  TooltipRoot,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
  TooltipArrow,
  TooltipPortal,
};
