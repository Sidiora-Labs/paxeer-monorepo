import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { VariantProps, tv } from "tailwind-variants";
import { CloseIcon } from "../icon/close";

const dialogVariants = tv({
  slots: {
    overlay: [
      "oui-dialog-overlay",
      "oui-fixed",
      "oui-inset-0",
      "oui-z-50",
      // Scrim: black at 48% on the dark theme, 26% on the light theme.
      "oui-bg-scrim/[0.48]",
      "[[data-oui-theme=light]_&]:oui-bg-scrim/[0.26]",
      "data-[state=open]:oui-animate-in",
      "data-[state=closed]:oui-animate-out",
      "data-[state=closed]:oui-fade-out-0",
      "data-[state=open]:oui-fade-in-0",
    ],
    content: [
      "oui-dialog-content",
      "oui-fixed",
      // RTL-EXCLUDE: Do not replace with `start-[50%]`.
      // Keep physical left centering here: start maps to right in RTL, which
      // breaks centering with translate-x-[-50%].
      "oui-left-[50%]",
      "oui-top-[50%]",
      "oui-z-50",
      "oui-w-full",
      "oui-max-w-lg",
      "oui-translate-x-[-50%]",
      "oui-translate-y-[-50%]",
      "oui-text-base-contrast-54",
      // Content inset: 16 on phones, 24 from the desktop breakpoint up.
      "oui-px-4 lg:oui-px-6",
      "oui-rounded-lg",
      // 1px line border on every dialog, dark and light.
      "oui-border",
      "oui-border-line",
      "oui-shadow-lg",
      "oui-duration-200",
      "data-[state=open]:oui-animate-in",
      "data-[state=closed]:oui-animate-out",
      "data-[state=closed]:oui-fade-out-0",
      "data-[state=open]:oui-fade-in-0",
      "data-[state=closed]:oui-zoom-out-95",
      "data-[state=open]:oui-zoom-in-95",
      "data-[state=closed]:oui-slide-out-to-left-1/2",
      "data-[state=closed]:oui-slide-out-to-top-[48%]",
      "data-[state=open]:oui-slide-in-from-left-1/2",
      "data-[state=open]:oui-slide-in-from-top-[48%]",
    ],
    // Body padding: 16 on phones, 24 from the desktop breakpoint up.
    body: ["oui-dialog-body", "oui-py-4 lg:oui-py-6", "oui-text-xs"],
    // 32 circle, centred vertically in the 56 header, 12 from the edge (16 on desktop).
    close: [
      "oui-dialog-close-btn",
      "oui-absolute",
      "oui-end-3 lg:oui-end-4",
      "oui-top-3",
      "oui-flex",
      "oui-size-8",
      "oui-items-center",
      "oui-justify-center",
      "oui-rounded-full",
      "oui-bg-base-6",
      "oui-text-base-contrast-54",
      "oui-transition-colors",
      "hover:oui-bg-base-5",
      "hover:oui-text-base-contrast",
      "disabled:oui-pointer-events-none",
    ],
    header: ["oui-dialog-header", "oui-flex", "oui-flex-col"],
    // Footer: one button is a full-width lg pill; a secondary + primary pair
    // is right-aligned at md, 8 apart.
    footer: [
      "oui-dialog-footer",
      "oui-flex",
      "oui-flex-row",
      "oui-items-center",
      "oui-justify-end",
      // Use gap instead of space-x so spacing works in both LTR and RTL.
      "oui-gap-2",
      "oui-pt-0",
      "oui-pb-4 lg:oui-pb-6",
      "[&>*]:oui-rounded-full",
      "[&>*:only-child]:oui-w-full",
      "[&>*:only-child]:oui-h-control-lg",
      "[&>*:only-child]:oui-px-5",
      "[&>*:only-child]:oui-text-base",
      // Default full-width buttons shrink to their label in a pair; explicit widths stay.
      "[&>.oui-w-full:not(:only-child)]:oui-w-auto",
      "[&>*:not(:only-child)]:oui-min-w-24",
      "[&>*:not(:only-child)]:oui-h-control-md",
      "[&>*:not(:only-child)]:oui-px-4",
      "[&>*:not(:only-child)]:oui-text-sm",
    ],
    // Header: 56 tall, title 18/600 on the start edge, clear of the close button.
    title: [
      "oui-dialog-title",
      "oui-min-h-control-xl",
      "oui-flex",
      "oui-items-center",
      "oui-pe-10",
      "oui-text-lg",
      "oui-font-semibold",
      "oui-text-base-contrast",
    ],
    desc: [
      "oui-dialog-desc",
      "oui-text-xs",
      "oui-text-warning-darken",
      "oui-pb-4",
      "oui-text-center",
    ],
  },
  variants: {
    size: {
      xs: {
        content: [
          // Under 768 the screen width less 16 a side; 320 from 768 up.
          "oui-max-w-[calc(100vw-32px)]",
          "lg:oui-max-w-xs",
          // Under 768 the title is 20/600 and centred; 18/600 on the start edge from 768 up.
          "max-lg:[&_.oui-dialog-title]:oui-text-xl",
          "max-lg:[&_.oui-dialog-title]:oui-text-center",
          "max-lg:[&_.oui-dialog-title]:oui-justify-center",
          "max-lg:[&_.oui-dialog-title]:oui-ps-10",
        ],
      },
      sm: {
        content: ["oui-max-w-sm"], //360
      },
      md: {
        content: ["oui-max-w-md"], //420
      },
      lg: {
        content: ["oui-max-w-lg"], //480
      },
      xl: {
        content: ["oui-max-w-xl"], //540
      },
    },
    intensity: {
      100: {
        content: ["oui-bg-base-1"],
      },
      200: {
        content: ["oui-bg-base-2"],
      },
      300: {
        content: ["oui-bg-base-3"],
      },
      400: {
        content: ["oui-bg-base-4"],
      },
      500: {
        content: ["oui-bg-base-5"],
      },
      600: {
        content: ["oui-bg-base-6"],
      },
      700: {
        content: ["oui-bg-base-7"],
      },
      800: {
        content: ["oui-bg-base-8"],
      },
      900: {
        content: ["oui-bg-base-9"],
      },
    },
  },
  defaultVariants: {
    intensity: 800,
  },
});

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => {
  const { overlay } = dialogVariants();
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={overlay({ className })}
      {...props}
    />
  );
});
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

export type DialogContentProps = React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> &
  VariantProps<typeof dialogVariants> & {
    closable?: boolean;
    onClose?: () => void;
    overlyClassName?: string;
  };

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      overlyClassName,
      className,
      children,
      size,
      closable = true,
      intensity,
      ...props
    },
    ref,
  ) => {
    const { content, close } = dialogVariants({ className, size, intensity });
    return (
      <DialogPortal>
        <DialogOverlay className={overlyClassName} />
        <DialogPrimitive.Content
          ref={ref}
          className={content({ className })}
          {...props}
        >
          {children}
          {closable && (
            <DialogPrimitive.Close
              className={close()}
              data-testid="oui-testid-dialog-content-close-btn"
            >
              <CloseIcon size={16} color="inherit" opacity={1} />
              <span className="oui-sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const { header } = dialogVariants();
  return <div className={header({ className })} {...props} />;
};
DialogHeader.displayName = "DialogHeader";

const DialogBody = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const { body } = dialogVariants();
  return <div className={body({ className })} {...props} />;
};

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const { footer } = dialogVariants();
  return <div className={footer({ className })} {...props} />;
};
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => {
  const { title } = dialogVariants();
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={title({ className })}
      {...props}
    />
  );
});
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => {
  const { desc } = dialogVariants();
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={desc({ className })}
      {...props}
    />
  );
});
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
