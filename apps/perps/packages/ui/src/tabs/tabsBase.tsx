import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { VariantProps } from "tailwind-variants";
import { tv } from "../utils/tv";

/**
 * Three kinds of tabs, chosen by `variant` and `size`:
 * - `text`: underline tabs. Label 14/600 (16/600 at lg and xl), 44 tall
 *   (40 at sm), 24 apart; the selected label is foreground with a 2px
 *   primary bar the label's width; the strip has a 1px hairline under it.
 * - `contained` `lg`: panel tabs on desktop. Equal cells filling the strip,
 *   44 tall, 14/600; the selected cell takes the panel fill with a 2px
 *   primary line on its top edge, the others sit on base-7 with a secondary
 *   label. Below 1024px the same tabs render as 36 tall filter chips.
 * - `contained` `sm`: compact tinted pills, 24 tall, padding 8, 12/600;
 *   selected = primary at 12% with a foreground label.
 * - `contained` `md` (default) and `xl`: filter chips. Pills 32 tall on
 *   desktop and 36 on phone (36 at xl), padding 12, 14/600, 4 apart on
 *   desktop and 8 on phone; selected = inverted (foreground fill, page-colour
 *   label), others on base-6.
 */
const tabsVariants = tv({
  slots: {
    list: [
      "oui-tabs-list",
      "oui-header-list",
      "oui-flex",
      "oui-items-center",
      "empty:before:oui-block",
    ],
    content: [
      "oui-tabs-content",
      "oui-ring-offset-base-10",
      "focus-visible:oui-outline-none",
      "focus-visible:oui-ring-2",
      "focus-visible:oui-ring-primary",
      "focus-visible:oui-ring-offset-2",
    ],
    trigger: [
      "oui-tab-trigger",
      "oui-tabs-trigger",
      "oui-inline-flex",
      "oui-items-center",
      "oui-justify-center",
      "oui-whitespace-nowrap",
      "oui-box-border",
      "oui-font-semibold",
      "oui-text-base-contrast-54 hover:oui-text-base-contrast-80",
      "oui-ring-offset-base-10",
      "oui-transition-colors",
      /** `gap-x` mirrors correctly in RTL; `space-x` uses asymmetric margins that can overlap pill corners. */
      "oui-gap-x-1",
      "focus-visible:oui-outline-none",
      "focus-visible:oui-ring-2",
      "focus-visible:oui-ring-primary",
      "focus-visible:oui-ring-offset-2",
      "disabled:oui-pointer-events-none",
      "disabled:oui-opacity-disabled",
    ],
    icon: ["oui-text-inherit"],
  },
  variants: {
    variant: {
      text: {
        list: ["oui-gap-x-6", "oui-border-b", "oui-border-line"],
        trigger: [
          "oui-group",
          "oui-relative",
          "data-[state=active]:oui-text-base-contrast",
          "data-[state=active]:after:oui-content-['']",
          "data-[state=active]:after:oui-block",
          "data-[state=active]:after:oui-h-0.5",
          "data-[state=active]:after:oui-bg-primary",
          "data-[state=active]:after:oui-absolute",
          "data-[state=active]:after:oui-bottom-0",
          "data-[state=active]:after:oui-start-0",
          "data-[state=active]:after:oui-end-0",
        ],
      },
      contained: {
        list: [],
        trigger: ["oui-group"],
        icon: ["oui-text-inherit"],
      },
    },
    size: {
      sm: {},
      md: {},
      lg: {},
      xl: {},
    },
  },
  compoundVariants: [
    // Underline tabs.
    {
      size: "sm",
      variant: "text",
      className: {
        list: ["empty:before:oui-h-10"],
        trigger: ["oui-text-sm", "oui-h-10"],
        icon: ["oui-w-4", "oui-h-4"],
      },
    },
    {
      size: "md",
      variant: "text",
      className: {
        list: ["empty:before:oui-h-11"],
        trigger: ["oui-text-sm", "oui-h-11"],
        icon: ["oui-w-4", "oui-h-4"],
      },
    },
    {
      size: ["lg", "xl"],
      variant: "text",
      className: {
        list: ["empty:before:oui-h-11"],
        trigger: ["oui-text-base", "oui-h-11"],
        icon: ["oui-w-5", "oui-h-5"],
      },
    },
    // Compact tinted pills.
    {
      size: "sm",
      variant: "contained",
      className: {
        list: ["oui-gap-x-1", "empty:before:oui-h-control-xs"],
        trigger: [
          /** `!rounded` defeats host/segment overrides that strip one physical corner under `[dir="rtl"]` + `:first-child`. */
          "!oui-rounded-full",
          "oui-h-control-xs",
          "oui-px-2",
          "oui-text-xs",
          "hover:oui-text-base-contrast",
          "data-[state=active]:oui-bg-primary/[0.12]",
          "data-[state=active]:oui-text-base-contrast",
        ],
        icon: ["oui-w-3", "oui-h-3"],
      },
    },
    // Filter chips.
    {
      size: ["md", "xl"],
      variant: "contained",
      className: {
        list: ["oui-gap-x-2", "xl:oui-gap-x-1"],
        trigger: [
          "!oui-rounded-full",
          "oui-px-3",
          "oui-text-sm",
          "oui-bg-base-6",
          "oui-text-base-contrast",
          "hover:oui-bg-base-5",
          "hover:oui-text-base-contrast",
          "data-[state=active]:oui-bg-base-contrast",
          "data-[state=active]:oui-text-base-10",
        ],
        icon: ["oui-w-4", "oui-h-4"],
      },
    },
    {
      size: "md",
      variant: "contained",
      className: {
        list: ["empty:before:oui-h-9", "xl:empty:before:oui-h-control-sm"],
        trigger: ["oui-h-9", "xl:oui-h-control-sm"],
      },
    },
    {
      size: "xl",
      variant: "contained",
      className: {
        list: ["empty:before:oui-h-9"],
        trigger: ["oui-h-9"],
      },
    },
    // Panel tabs on desktop; filter chips (36) on phone.
    {
      size: "lg",
      variant: "contained",
      className: {
        list: [
          "max-xl:oui-gap-x-2",
          "max-xl:empty:before:oui-h-9",
          "xl:oui-gap-x-0",
          "xl:empty:before:oui-h-11",
        ],
        trigger: [
          "max-xl:!oui-rounded-full",
          "max-xl:oui-h-9",
          "max-xl:oui-px-3",
          "max-xl:oui-bg-base-6",
          "max-xl:oui-text-base-contrast",
          "max-xl:hover:oui-bg-base-5",
          "max-xl:data-[state=active]:oui-bg-base-contrast",
          "max-xl:data-[state=active]:oui-text-base-10",
          "xl:!oui-rounded-none",
          "xl:oui-flex-1",
          "xl:oui-h-11",
          "xl:oui-px-4",
          "xl:oui-bg-base-7",
          "xl:hover:oui-bg-base-6",
          "xl:oui-border-t-2",
          "xl:oui-border-transparent",
          "xl:data-[state=active]:oui-bg-base-9",
          "xl:data-[state=active]:oui-border-primary",
          "xl:data-[state=active]:oui-text-base-contrast",
          "oui-text-sm",
        ],
        icon: ["oui-w-4", "oui-h-4"],
      },
    },
  ],
  defaultVariants: {
    size: "md",
    variant: "text",
  },
});

const TabsBase = TabsPrimitive.Root;

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> &
    VariantProps<typeof tabsVariants>
>((originProps, ref) => {
  const { className, size, variant, ...props } = originProps;
  const { list } = tabsVariants({ size, variant });
  return (
    <TabsPrimitive.List
      ref={ref}
      className={list({ className })}
      {...props}
      tabIndex={-1}
    />
  );
});

TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> &
    VariantProps<typeof tabsVariants> & {
      icon?: React.ReactElement;
      "data-testid"?: string;
    }
>((originProps, ref) => {
  const { className, size, children, icon, variant, ...props } = originProps;
  const { trigger, icon: iconClassName } = tabsVariants({ size, variant });
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={trigger({ className })}
      {...props}
    >
      {typeof icon !== "undefined"
        ? React.cloneElement(icon, { className: iconClassName(), opacity: 1 })
        : null}
      <span>{children}</span>
    </TabsPrimitive.Trigger>
  );
});

TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

function isFocusVisible(panel: HTMLElement) {
  try {
    return panel.matches(":focus-visible");
  } catch {
    return false;
  }
}

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content> &
    VariantProps<typeof tabsVariants>
>((oriProps, ref) => {
  const { className, size, children, ...props } = oriProps;
  const { content } = tabsVariants({ size });
  const node = React.useRef<HTMLDivElement>(null);
  const [tabStop, setTabStop] = React.useState(0);
  React.useImperativeHandle(ref, () => node.current!);
  React.useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    const sync = () => {
      const focusable = Array.from(
        element.querySelectorAll<HTMLElement>(
          'button,a[href],input:not([type="hidden"]),textarea,select,[tabindex],[contenteditable="true"]',
        ),
      ).some(
        (child) =>
          child.tabIndex >= 0 &&
          !child.matches(":disabled") &&
          !child.closest("[hidden],[inert]") &&
          child.getClientRects().length > 0 &&
          getComputedStyle(child).visibility === "visible" &&
          getComputedStyle(child).opacity !== "0",
      );
      setTabStop(focusable ? -1 : 0);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "tabindex", "hidden"],
    });
    return () => observer.disconnect();
  }, []);
  return (
    <TabsPrimitive.Content
      ref={node}
      className={content({ className })}
      {...props}
      tabIndex={props.tabIndex ?? tabStop}
      onFocus={(event) => {
        if (
          event.target === event.currentTarget &&
          isFocusVisible(event.currentTarget)
        ) {
          event.currentTarget.scrollIntoView({
            block: "start",
            inline: "nearest",
          });
        }
        props.onFocus?.(event);
      }}
    >
      {children}
    </TabsPrimitive.Content>
  );
});

TabsContent.displayName = TabsPrimitive.Content.displayName;

export { TabsBase, TabsList, TabsTrigger, TabsContent, tabsVariants };
