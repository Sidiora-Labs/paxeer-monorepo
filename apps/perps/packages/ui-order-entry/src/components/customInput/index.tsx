import { forwardRef, PropsWithChildren, ReactNode } from "react";
import { EMPTY_LIST } from "@paxeer-network/types";
import { cn, inputFormatter, Input, InputProps } from "@paxeer-network/ui";
import { useOrderEntryContext } from "../orderEntryContext";

// Run before the numeric formatter can turn a pasted "-1" into "1".
const unsignedOrderValue = {
  onRenderBefore: String,
  onSendBefore: (value: string) => /[-\u2212]/.test(value) ? "" : value,
};

export type CustomInputProps = {
  label: string;
  suffix?: ReactNode;
  placeholder?: string;
  id: string;
  className?: string;
  name?: string;
  onChange?: (value: string) => void;
  value?: InputProps["value"];
  autoFocus?: InputProps["autoFocus"];
  error?: string;
  onFocus?: InputProps["onFocus"];
  onBlur?: InputProps["onBlur"];
  formatters?: InputProps["formatters"];
  overrideFormatters?: InputProps["formatters"];
  classNames?: InputProps["classNames"];
  readonly?: boolean;
  prefix?: ReactNode;
};

export const CustomInput = forwardRef<HTMLInputElement, CustomInputProps>(
  (props, ref) => {
    const { placeholder = "0" } = props;
    const { errorMsgVisible } = useOrderEntryContext();

    return (
      <Input.tooltip
        inputMode="decimal"
        ref={ref}
        tooltip={errorMsgVisible ? props.error : undefined}
        autoComplete={"off"}
        autoFocus={props.autoFocus}
        size={"lg"}
        placeholder={props.readonly ? "" : placeholder}
        id={props.id}
        name={props.name}
        color={props.error ? "danger" : undefined}
        prefix={
          props.prefix || (
            <InputLabel id={props.id} className={props.classNames?.prefix}>
              {props.label}
            </InputLabel>
          )
        }
        suffix={props.suffix}
        value={props.readonly ? "" : props.value || ""}
        // onChange={props.onChange}
        onValueChange={props.onChange}
        onFocus={(event) => {
          props.onFocus?.(event);
        }}
        onBlur={(event) => {
          props.onBlur?.(event);
        }}
        formatters={
          props.overrideFormatters || [
            ...(props.formatters ?? EMPTY_LIST),
            inputFormatter.numberFormatter,
            inputFormatter.currencyFormatter,
            inputFormatter.decimalPointFormatter,
            unsignedOrderValue,
          ]
        }
        classNames={{
          // Stacked field: 56 tall, radius 8 on every corner, the primitive's
          // 1px line-12 border and fill. 8 + label 16 + value 24 + 8 = 56.
          root: cn(
            "oui-orderEntry-customInput paxeer-network-order-entry oui-relative oui-h-control-xl oui-rounded oui-px-3",
            props.className,
            props.classNames?.root,
          ),
          // Value line: 24 tall, 24 from the top, under the label.
          input: cn(
            "oui-mt-6 oui-h-6 oui-self-start oui-text-base oui-tabular-nums",
            props?.classNames?.input,
          ),
          // prefix: cn(props.classNames?.prefix),
          suffix: cn(
            // Unit: 14/20 at the end, centred on the value line.
            "oui-absolute oui-end-0 oui-top-6 oui-h-6 oui-justify-center oui-px-3 oui-py-0 oui-text-sm oui-text-base-contrast-54",
            props.classNames?.suffix,
          ),
        }}
        readOnly={props.readonly}
      />
    );
  },
);

CustomInput.displayName = "CustomInput";

const InputLabel = (
  props: PropsWithChildren<{ id: string; className?: string }>,
) => {
  return (
    <label
      htmlFor={props.id}
      className={cn(
        "oui-input-label oui-absolute oui-start-3 oui-top-2 oui-text-xs oui-font-normal oui-text-base-contrast-54",
        props.className,
      )}
    >
      {props.children}
    </label>
  );
};
