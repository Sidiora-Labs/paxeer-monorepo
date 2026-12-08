import { DayPicker } from "react-day-picker";
import { cnBase } from "tailwind-variants";
import { ChevronLeftIcon, ChevronRightIcon } from "../../icon";
import { useLocale } from "../../locale";

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  const [locale] = useLocale("picker");
  return (
    <DayPicker
      locale={locale.dayPicker}
      showOutsideDays={showOutsideDays}
      className={cnBase(
        "oui-rounded oui-bg-base-8 oui-px-3 oui-py-2 oui-text-base-contrast-80",
        className,
      )}
      classNames={{
        months:
          "oui-flex oui-flex-col sm:oui-flex-row oui-gap-y-4 sm:oui-gap-x-6 sm:oui-gap-y-0",
        month: "oui-space-y-2",
        caption:
          "oui-relative oui-flex oui-h-8 oui-items-center oui-justify-center",
        caption_label: "oui-text-sm oui-font-semibold oui-text-base-contrast",
        nav: "oui-flex oui-items-center oui-gap-x-1",
        nav_button: cnBase(
          "oui-inline-flex oui-size-8 oui-items-center oui-justify-center oui-rounded-full oui-bg-transparent oui-p-0 oui-text-base-contrast-54 hover:oui-bg-base-5 hover:oui-text-base-contrast disabled:oui-pointer-events-none disabled:oui-opacity-disabled",
        ),
        nav_button_previous: "oui-absolute oui-start-0",
        nav_button_next: "oui-absolute oui-end-0",
        table: "oui-w-full oui-border-collapse",
        head_row: "oui-flex",
        head_cell:
          "oui-flex oui-h-8 oui-w-8 oui-items-center oui-justify-center oui-text-xs oui-font-normal oui-text-base-contrast-36",
        row: "oui-mt-1 oui-flex oui-w-full",
        cell: cnBase(
          "oui-relative oui-day-cell oui-size-8 oui-p-0 oui-text-center oui-text-sm focus-within:oui-relative focus-within:oui-z-20",
          props.mode === "range"
            ? "[&:has([aria-selected])]:oui-bg-base-5 [&:has([aria-selected].oui-day-outside)]:oui-bg-base-5/50 [&:has(>.day-range-start)]:oui-rounded-s-full [&:has(>.day-range-end)]:oui-rounded-e-full first:[&:has([aria-selected])]:oui-rounded-s-full last:[&:has([aria-selected])]:oui-rounded-e-full"
            : "oui-rounded-full",
        ),
        day: cnBase(
          //   buttonVariants({ variant: "ghost" }),
          "oui-inline-flex oui-size-8 oui-items-center oui-justify-center oui-rounded-full oui-p-0 oui-font-normal oui-text-base-contrast-80 hover:oui-bg-base-5 disabled:hover:oui-bg-transparent focus-visible:oui-outline-none focus-visible:oui-ring-2 focus-visible:oui-ring-primary",
        ),
        day_range_start: "day-range-start oui-font-semibold",
        day_range_end: "day-range-end oui-font-semibold",
        day_selected:
          "oui-font-semibold aria-selected:oui-bg-base-contrast aria-selected:oui-text-base-8 aria-selected:hover:oui-bg-base-contrast",
        day_today: "oui-ring-1 oui-ring-inset oui-ring-base-contrast-54",
        day_outside: "oui-day-outside oui-opacity-40",
        day_disabled: "oui-cursor-not-allowed oui-opacity-disabled",
        day_range_middle:
          "aria-selected:!oui-bg-transparent aria-selected:!oui-text-base-contrast aria-selected:!oui-font-normal",
        day_hidden: "oui-invisible",
        ...classNames,
      }}
      components={{
        IconLeft: ({ ...props }) => (
          <ChevronLeftIcon size={16} className="oui-text-inherit" opacity={1} />
        ),
        IconRight: ({ ...props }) => (
          <ChevronRightIcon
            size={16}
            className="oui-text-inherit"
            opacity={1}
          />
        ),
      }}
      {...props}
    />
  );
}

Calendar.displayName = "Calendar";

export { Calendar };
