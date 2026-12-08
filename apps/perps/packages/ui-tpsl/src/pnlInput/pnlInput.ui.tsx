import { tokenDisplayName } from "@paxeer-network/utils";
import { useMemo, useState } from "react";
import {
  CaretDownIcon,
  cn,
  Input,
  MenuItem,
  SimpleDropdownMenu,
} from "@paxeer-network/ui";
import { inputFormatter, Text } from "@paxeer-network/ui";
import { PNLInputState, PnLMode } from "./useBuilder.script";

export type PNLInputProps = PNLInputState & {
  testId?: string;
  quote: string;
};

export const PNLInput = (props: PNLInputProps) => {
  const {
    mode,
    modes,
    modeLabelMap,
    onModeChange,
    onValueChange,
    quote,
    quote_dp,
    value,
    pnl,
    disabled,
  } = props;

  const [isInputFocused, setIsInputFocused] = useState(false);

  const color = useMemo(() => {
    const num = Number(pnl);

    if (isNaN(num) || num === 0) return "";

    if (num > 0) return "oui-text-trade-profit";
    if (num < 0) return "oui-text-trade-loss";
  }, [pnl]);

  /** Use dedicated map so input prefix is decoupled from dropdown labels. */
  const prefixLabel = String(modeLabelMap[mode as PnLMode] ?? mode ?? "");
  /** Keep placeholder behavior while avoiding effect-driven state sync. */
  const placeholder = isInputFocused
    ? ""
    : mode === PnLMode.PERCENTAGE || mode === PnLMode.PERCENTAGE_FROM_MARK
      ? "%"
      : quote;

  return (
    <Input
      prefix={prefixLabel}
      size={"md"}
      placeholder={tokenDisplayName(placeholder)}
      align={"right"}
      value={value}
      disabled={disabled}
      data-testid={props.testId}
      autoComplete={"off"}
      onValueChange={onValueChange}
      formatters={[
        // inputFormatter.numberFormatter,
        props.formatter({ dp: quote_dp, mode }),
        inputFormatter.currencyFormatter,
        inputFormatter.decimalPointFormatter,
      ]}
      // className={color}
      classNames={{
        input: cn("oui-font-normal oui-tabular-nums", color),
        prefix: "oui-text-base-contrast-54 oui-text-xs",
        root: cn(
          "oui-w-full oui-pe-1",
          disabled && "oui-opacity-disabled oui-cursor-not-allowed",
        ),
      }}
      onFocus={() => {
        setIsInputFocused(true);
        props.setFocus(true);
      }}
      onBlur={() => {
        setIsInputFocused(false);
        props.setFocus(false);
      }}
      // value={props.value}
      suffix={
        <>
          {(mode === PnLMode.PERCENTAGE ||
            mode === PnLMode.PERCENTAGE_FROM_MARK) &&
            !!value && (
              <Text
                size={"sm"}
                color="inherit"
                className={cn("oui-ms-1", color)}
              >
                %
              </Text>
            )}
          <PNLMenus
            disabled={disabled}
            mode={mode}
            modes={modes}
            onModeChange={(item) => onModeChange(item.value as PnLMode)}
          />
        </>
      }
    />
  );
};

const PNLMenus = (props: {
  disabled?: boolean;
  mode?: string;
  modes: MenuItem[];
  onModeChange: (value: MenuItem) => void;
}) => {
  if (props.disabled) {
    return (
      <button
        type="button"
        className="oui-flex oui-size-8 oui-items-center oui-justify-center oui-rounded oui-text-base-contrast-36 oui-cursor-not-allowed"
        disabled
      >
        <CaretDownIcon size={12} color="inherit" />
      </button>
    );
  }

  return (
    <SimpleDropdownMenu
      currentValue={props.mode}
      menu={props.modes}
      align={"end"}
      size={"xs"}
      className={"oui-min-w-32"}
      onSelect={(item) => {
        if (!props.disabled) {
          props.onModeChange(item as MenuItem);
        }
      }}
    >
      <button
        type="button"
        className="oui-flex oui-size-8 oui-items-center oui-justify-center oui-rounded oui-text-base-contrast-54 hover:oui-text-base-contrast"
      >
        <CaretDownIcon size={12} color="inherit" />
      </button>
    </SimpleDropdownMenu>
  );
};
