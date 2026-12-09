import React, { FC, useId } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  Button,
  Flex,
  Input,
  Slider,
  Text,
  cn,
  cue,
  PlusIcon,
  ReduceIcon,
  inputFormatter,
  InputFormatter,
} from "@paxeer-network/ui";
import { LeverageScriptReturns } from "./leverage.script";

const IconButton: React.FC<{
  Icon: React.ComponentType<any>;
  onClick: React.MouseEventHandler<SVGSVGElement>;
  disabled: boolean;
}> = (props) => {
  const { Icon, onClick, disabled } = props;
  return (
    <Icon
      onClick={disabled ? undefined : onClick}
      className={cn(
        // 40 circle with a 20 glyph under 1024; 32 circle with a 16 glyph from 1024.
        "oui-mx-2 oui-size-10 oui-shrink-0 oui-rounded-full oui-bg-base-6 oui-p-2.5 oui-text-base-contrast-80 oui-transition-colors xl:oui-size-8 xl:oui-p-2",
        disabled
          ? "oui-cursor-not-allowed oui-opacity-disabled"
          : "oui-cursor-pointer oui-opacity-100 hover:oui-bg-base-5",
      )}
    />
  );
};

type LeverageInputProps = LeverageProps & {
  classNames?: {
    input?: string;
    unit?: string;
  };
  onInputBlur?: React.FocusEventHandler<HTMLInputElement>;
};

export const LeverageInput: React.FC<LeverageInputProps> = (props) => {
  const formatters = React.useMemo<InputFormatter[]>(
    () => [inputFormatter.numberFormatter, inputFormatter.dpFormatter(0)],
    [],
  );
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "oui-w-full",
        // Field: 48 tall on the base-6 surface, 8 radius.
        "oui-h-control-lg",
        "oui-rounded",
        "oui-bg-base-6",
        "oui-flex",
        "oui-items-center",
        "oui-justify-between",
        "oui-outline",
        "oui-outline-offset-0",
        "oui-outline-1",
        "oui-outline-transparent",
        "focus-within:oui-outline-primary-light",
        "oui-input-root",
        // Footer pair (the only buttons after the field): 44 on phones,
        // secondary + primary md (40) right-aligned on desktop.
        "max-xl:[&~*_.oui-button]:oui-h-11",
        "xl:[&~*_.oui-button]:oui-h-control-md",
        "xl:[&~*_.oui-button]:oui-w-auto",
        "xl:[&~*_.oui-button]:oui-min-w-24",
        "xl:[&~*_.oui-button]:oui-px-4",
        "xl:[&~*_.oui-button]:oui-text-sm",
      )}
    >
      <IconButton
        Icon={ReduceIcon}
        onClick={props.onLeverageReduce}
        disabled={props.isReduceDisabled}
      />
      <Flex itemAlign="center" justify="center" className="oui-me-4">
        <Input
          value={props.value}
          id={id}
          autoComplete="off"
          classNames={{
            input: cn("oui-text-end oui-text-xl oui-font-semibold"),
            root: cn(
              "oui-w-12",
              "oui-px-0",
              "oui-outline",
              "oui-outline-offset-0",
              "oui-outline-1",
              "oui-outline-transparent",
              "focus-within:oui-outline-primary-none",
            ),
          }}
          formatters={formatters}
          onChange={props.onInputChange}
          onBlur={props.onInputBlur}
        />
        <div
          className={cn(
            "oui-ms-1 oui-select-none",
            "oui-text-base oui-text-base-contrast-36",
          )}
        >
          x
        </div>
      </Flex>
      <IconButton
        Icon={PlusIcon}
        onClick={props.onLeverageIncrease}
        disabled={props.isIncreaseDisabled}
      />
    </label>
  );
};

export type LeverageProps = LeverageScriptReturns;

export const Leverage: FC<LeverageProps> = (props) => {
  const { currentLeverage } = props;
  const { t } = useTranslation();
  return (
    <Flex itemAlign={"start"} direction={"column"} mb={0}>
      <LeverageHeader currentLeverage={currentLeverage} />
      <LeverageInput {...props} />
      <LeverageSelector {...props} />
      <LeverageSlider {...props} />
      <LeverageFooter {...props} />
    </Flex>
  );
};

export const LeverageFooter: FC<LeverageProps & { isMobile?: boolean }> = (
  props,
) => {
  const { t } = useTranslation();
  return (
    // Desktop: secondary + primary at md, right-aligned. Phone: an even 44 pair.
    // Button sizes come from the field's sibling rule in LeverageInput.
    <Flex
      direction={"row"}
      justify={"end"}
      gap={2}
      width={"100%"}
      mt={0}
      pt={6}
    >
      <Button
        variant="contained"
        color="gray"
        fullWidth
        onClick={props.onCancel}
        data-testid="oui-testid-leverage-cancel-btn"
        size={props.isMobile ? "md" : "lg"}
      >
        {t("common.cancel")}
      </Button>
      <Button
        fullWidth
        loading={props.isLoading}
        onClick={props.onSave}
        data-testid="oui-testid-leverage-save-btn"
        disabled={props.disabled}
        size={props.isMobile ? "md" : "lg"}
      >
        {t("common.save")}
      </Button>
    </Flex>
  );
};

export type LeverageHeaderProps = Pick<LeverageProps, "currentLeverage">;

export const LeverageHeader: FC<LeverageHeaderProps> = (props) => {
  const { t } = useTranslation();
  const { currentLeverage } = props;
  return (
    <Flex justify={"center"} width={"100%"} mb={3}>
      <Flex gap={1} itemAlign="center">
        {`${t("common.current")}:`}
        <Text.numeral unit="x" size={"sm"} intensity={80} dp={0}>
          {currentLeverage ?? "--"}
        </Text.numeral>
      </Flex>
    </Flex>
  );
};

interface LeverageSelectorProps {
  value: number;
  onLeverageChange: (value: number) => void;
  toggles: number[];
}

export const LeverageSelector: React.FC<LeverageSelectorProps> = (props) => {
  const { value, onLeverageChange } = props;
  return (
    <Flex
      itemAlign="center"
      justify="between"
      width={"100%"}
      mt={4}
      gap={2}
      className="oui-text-xs oui-font-semibold oui-text-base-contrast-80"
    >
      {props.toggles.map((option) => (
        <Flex
          key={option}
          itemAlign="center"
          justify="center"
          className={cn(
            `oui-box-border oui-h-control-sm oui-flex-1 oui-cursor-pointer oui-rounded-full oui-border oui-border-solid oui-bg-clip-padding oui-px-3 oui-transition-colors`,
            value === option
              ? "oui-border-primary oui-bg-base-6 oui-text-primary-light"
              : "oui-border-line-12 hover:oui-bg-base-6",
          )}
          onClick={() => {
            if (value !== option) cue("select");
            onLeverageChange?.(option);
          }}
        >
          <Flex
            itemAlign="center"
            justify="center"
            className={cn(`oui-select-none`)}
          >
            {option}x
          </Flex>
        </Flex>
      ))}
    </Flex>
  );
};

export type LeverageSliderProps = {
  maxLeverage?: number;
  value: number;
  onLeverageChange: (value: number) => void;
  setShowSliderTip: (value: boolean) => void;
  showSliderTip: boolean;
  className?: string;
  onValueCommit?: (value: number[]) => void;
  leverageLevers: number[];
  marks?: { label: string; value: number }[];
};

const getMarkPosition = (
  item: number,
  index: number,
  max: number,
  total: number,
) => {
  // Use the same calculation logic as Slider component marks array
  const min = 1;
  const maxSteps = max - min;
  const percentPerStep = 100 / maxSteps;
  const position = percentPerStep * (item - min);

  // Keep boundary adjustments
  if (index === 0) return Math.min(position + 2, 100);
  if (index === total - 1) return Math.max(position - 3, 0);
  return position;
};

export const LeverageSlider: FC<LeverageSliderProps> = (props) => {
  const {
    leverageLevers,
    maxLeverage = 0,
    className,
    value,
    showSliderTip,
    marks,
  } = props;

  // Use the maximum value of leverageLevers array as slider maximum
  const sliderMax =
    leverageLevers.length > 0 ? Math.max(...leverageLevers) : maxLeverage;

  return (
    <Box pt={4} pb={7} width={"100%"} className={className}>
      <Slider
        step={1}
        max={maxLeverage}
        min={1}
        // markLabelVisible={true}
        marks={marks}
        // markCount={markCount}
        value={[value]}
        onValueChange={(e) => {
          props.onLeverageChange(e[0]);
          props.setShowSliderTip(true);
        }}
        color="primary"
        onValueCommit={(e) => {
          cue("select");
          props.onValueCommit?.(e);
          props.setShowSliderTip(false);
        }}
        showTip={showSliderTip}
        tipFormatter={(value) => {
          return `${value}x`;
        }}
      />
      <div className="oui-relative oui-w-full oui-pt-3">
        {leverageLevers?.map((item, index) => {
          const position = getMarkPosition(
            item,
            index,
            sliderMax,
            leverageLevers.length,
          );

          return (
            <button
              key={item}
              onClick={() => {
                if (Number(props.value) !== item) cue("select");
                props.onLeverageChange(item);
                props.onValueCommit?.([item]);
              }}
              className={cn(
                "oui-absolute oui-pb-3 oui-text-2xs oui-font-semibold oui-transform oui--translate-x-1/2",
                Number(props.value) >= Number(item)
                  ? "oui-text-primary-light"
                  : "oui-text-base-contrast-54",
              )}
              style={{
                left: `${position}%`,
              }}
              data-testid={`oui-testid-leverage-${item}-btn`}
            >
              {`${item}x`}
            </button>
          );
        })}
      </div>
    </Box>
  );
};
