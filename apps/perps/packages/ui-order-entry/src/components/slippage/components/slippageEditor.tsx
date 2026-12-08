import {
  FC,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  cn,
  ExclamationFillIcon,
  Flex,
  Input,
  inputFormatter,
  modal,
  Text,
  Tooltip,
  TooltipTrigger,
} from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";

interface SlippageProps {
  initialValue?: number;
  isMobile?: boolean;
}

const options = [0.01, 0.05, 0.1];

export const SlippageEditor = forwardRef<
  { getValue: () => number | undefined },
  SlippageProps
>((props, ref) => {
  const { t } = useTranslation();
  const [value, setValue] = useState<number>();
  const [customValue, setCustomValue] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);

  useImperativeHandle(ref, () => ({
    getValue: () =>
      customValue ? new Decimal(customValue)?.toNumber() : value,
  }));

  useEffect(() => {
    if (props.initialValue && !options.includes(props.initialValue!)) {
      setCustomValue(props.initialValue!.toString());
    } else {
      setValue(props.initialValue);
    }
  }, [props.initialValue, open]);

  const onClick = (val: number) => {
    setValue(val);
    setCustomValue("");
    setError(undefined);
  };

  const onValueChange = (val: string) => {
    if (!val) {
      setCustomValue(val);
      return;
    }

    const d = new Decimal(val);
    setValue(undefined);
    if (d.gt(3)) {
      setCustomValue("3");
      setError(t("orderEntry.slippage.error.exceed"));
    } else {
      setCustomValue(val);
      setError(undefined);
    }
  };

  const toolTipButton = props.isMobile ? (
    <button
      onClick={() => {
        // setOpen(true)
        modal.alert({
          title: t("common.tips"),
          message: <Text size="2xs">{t("orderEntry.slippage.tips")}</Text>,
        });
      }}
    >
      <ExclamationFillIcon className="oui-text-base-contrast-54" size={16} />
    </button>
  ) : (
    <Tooltip
      // @ts-ignore
      content={
        <Text intensity={80} size="2xs">
          {t("orderEntry.slippage.tips")}
        </Text>
      }
      className="oui-w-64 oui-bg-base-6"
      arrow={{ className: "oui-fill-base-6" }}
    >
      <TooltipTrigger>
        <ExclamationFillIcon className="oui-text-base-contrast-54" size={16} />
      </TooltipTrigger>
    </Tooltip>
  );

  return (
    // The choice row (second child) shares the width evenly.
    <div className="oui-orderEntry-slippageEditor oui-text-xs [&>*:nth-child(2)>*]:oui-flex-1">
      <Flex mb={3} gapX={1} itemAlign="center">
        <Text size="sm">{t("orderEntry.slippage")}</Text>
        {toolTipButton}
      </Flex>
      <Flex gapX={2}>
        {options.map((item) => {
          const isActive = value === item;
          return (
            <SlippageItem
              key={item}
              value={item}
              isActive={isActive}
              onClick={() => {
                onClick(item);
              }}
            />
          );
        })}

        {/* RTL-EXCLUDE: Keep the numeric value and percent suffix in LTR order. */}
        <div dir="ltr">
          <Input
            suffix="%"
            formatters={[
              inputFormatter.numberFormatter,
              inputFormatter.dpFormatter(2),
            ]}
            value={customValue}
            onValueChange={onValueChange}
            classNames={{
              root: cn(
                "oui-slippageEditor-customInput",
                "oui-rounded oui-bg-base-6",
                "oui-h-control-lg oui-w-full oui-min-w-20",
              ),
              input: "oui-text-base-contrast",
              additional: "oui-ps-1",
            }}
          />
        </div>
      </Flex>
      {!!error && (
        <Box mt={3} className="oui-w-full">
          <Text size="2xs" color="danger">
            {error}
          </Text>
        </Box>
      )}
    </div>
  );
});

type SlippageItemProps = {
  value: number;
  isActive: boolean;
  onClick: () => void;
};

const SlippageItem: FC<SlippageItemProps> = ({ value, isActive, onClick }) => {
  return (
    <Flex
      intensity={600}
      justify="center"
      itemAlign="center"
      r="md"
      className={cn(
        "oui-slippageEditor-option",
        // Field-height choice: 48, on the base-6 surface.
        "oui-h-control-lg oui-min-w-20 oui-border oui-font-semibold oui-cursor-pointer oui-select-none oui-transition-colors",
        isActive
          ? "oui-border-primary oui-bg-primary/[0.08] oui-text-primary-light"
          : "oui-border-transparent oui-bg-base-6 oui-text-base-contrast-80 hover:oui-border-line-12",
      )}
      onClick={onClick}
    >
      <Text size="sm">{value}%</Text>
    </Flex>
  );
};
