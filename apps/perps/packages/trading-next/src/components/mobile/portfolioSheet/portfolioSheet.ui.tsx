import { FC, useCallback, useId } from "react";
import React from "react";
import { Trans, useTranslation } from "@paxeer-network/i18n";
import {
  ArrowDownShortIcon,
  ArrowLeftRightIcon,
  ArrowUpShortIcon,
  Button,
  cn,
  Divider,
  EyeCloseIcon,
  EyeIcon,
  Flex,
  Grid,
  Input,
  inputFormatter,
  InputFormatter,
  modal,
  PlusIcon,
  ReduceIcon,
  RefreshIcon,
  Statistic,
  Text,
} from "@paxeer-network/ui";
import { LeverageProps, LeverageSlider } from "@paxeer-network/ui-leverage";
import { USDCIcon } from "../accountSheet/icons";
import {
  getMarginRatioColor,
  PortfolioSheetState,
} from "./portfolioSheet.script";
import { RiskIndicator } from "./riskIndicator";

export const PortfolioSheet: FC<PortfolioSheetState> = (props) => {
  return (
    <Flex
      className="oui-portfolioSheet"
      direction={"column"}
      gap={4}
      width={"100%"}
    >
      <Asset {...props} />
      <Divider className="oui-w-full" />
      <MarginRatio {...props} />
      {/* <Leverage {...props} /> */}
      {/* <Divider className="oui-w-full" /> */}
      {/* <AvailableBalance {...props} /> */}
      <Buttons {...props} />
    </Flex>
  );
};

const Asset: FC<PortfolioSheetState> = (props) => {
  const { t } = useTranslation();

  const onUnsettleClick = useCallback(() => {
    return modal.confirm({
      title: t("settle.settlePnl"),
      // maxWidth: "xs",
      content: (
        <Text intensity={54} size="xs">
          {/* @ts-ignore */}
          <Trans i18nKey="settle.settlePnl.description" />
        </Text>
      ),
      onCancel: () => {
        return Promise.reject();
      },
      onOk: () => {
        if (typeof props.onSettlePnL !== "function") {
          return Promise.resolve();
        }
        return props.onSettlePnL().catch((e) => {});
      },
    });
  }, [t]);

  const clsName =
    props.totalUnrealizedROI > 0
      ? "oui-text-success-darken"
      : "oui-text-danger-darken";

  return (
    <Flex direction={"column"} gap={0} width={"100%"}>
      <Flex direction={"column"} itemAlign={"start"} width={"100%"} gap={1}>
        <Text.formatted
          size="xs"
          intensity={54}
          suffix={
            props.hideAssets ? (
              <EyeIcon
                opacity={1}
                size={16}
                className="oui-text-primary-light"
              />
            ) : (
              <EyeCloseIcon
                opacity={1}
                size={16}
                className="oui-text-primary-light"
              />
            )
          }
          onClick={() => {
            props.toggleHideAssets();
          }}
          className="oui-cursor-pointer"
        >
          {`${t("common.totalValue")} (USDL)`}
        </Text.formatted>
        <Text.numeral
          size="3xl"
          weight="bold"
          // coloring
          dp={2}
          padding={false}
          visible={!props.hideAssets}
        >
          {props.totalValue ?? "--"}
        </Text.numeral>
      </Flex>
      <Grid cols={2} rows={1} width={"100%"}>
        <Statistic
          label={`${t("common.unrealizedPnl")} (USDL)`}
          classNames={{
            root: "oui-h-row-setting oui-justify-center oui-gap-1",
            label: "oui-text-xs oui-text-base-contrast-54",
          }}
        >
          <Flex gap={1}>
            <Text.pnl
              size="sm"
              coloring
              dp={2}
              padding={false}
              visible={!props.hideAssets}
            >
              {props.aggregated.total_unreal_pnl}
            </Text.pnl>
            {!props.hideAssets && (
              <Text.roi
                size="sm"
                dp={2}
                padding={false}
                rule="percentages"
                prefix={"("}
                suffix={")"}
                className={clsName}
              >
                {props.totalUnrealizedROI}
              </Text.roi>
            )}
          </Flex>
        </Statistic>
        <Statistic
          label={`${t("trading.asset.unsettledPnl")} (USDL)`}
          classNames={{
            root: "oui-h-row-setting oui-justify-center oui-gap-1",
            label: "oui-text-xs oui-text-base-contrast-54",
          }}
        >
          <Flex justify={"between"} width={"100%"}>
            <Text.pnl
              size="sm"
              coloring
              dp={2}
              padding={false}
              visible={!props.hideAssets}
            >
              {props.aggregated.total_unsettled_pnl}
            </Text.pnl>
            <button
              className="oui-flex oui-h-control-sm oui-items-center oui-gap-1 oui-rounded-full oui-px-2 oui-transition-colors active:oui-bg-base-6"
              onClick={onUnsettleClick}
            >
              <RefreshIcon
                opacity={1}
                size={16}
                className="oui-text-primary-light"
              />
              <Text size="xs" weight="semibold" color="primary">
                {t("settle.settlePnl")}
              </Text>
            </button>
          </Flex>
        </Statistic>
      </Grid>
    </Flex>
  );
};
const MarginRatio: FC<PortfolioSheetState> = (props) => {
  const { t } = useTranslation();

  const { high, mid, low } = getMarginRatioColor(
    props.marginRatioVal,
    props.mmr,
  );

  return (
    <Grid cols={2} rows={1} width={"100%"}>
      <Statistic
        label={t("trading.asset.marginRatio")}
        classNames={{
          root: "oui-h-row-setting oui-justify-center oui-gap-1",
          label: "oui-text-xs oui-text-base-contrast-54",
        }}
      >
        <Flex gap={2}>
          <Text.numeral
            size="sm"
            rule="percentages"
            color="primary"
            dp={2}
            padding={false}
            visible={!props.hideAssets}
          >
            {props.marginRatioVal}
          </Text.numeral>
          {!props.hideAssets && (
            <RiskIndicator
              className={
                low
                  ? "oui-rotate-0"
                  : mid
                    ? "oui-rotate-90"
                    : high
                      ? "oui-rotate-180"
                      : ""
              }
            />
          )}
        </Flex>
      </Statistic>
      <Statistic
        label={`${t("trading.asset.free&TotalCollateral")} (USDL)`}
        classNames={{
          root: "oui-h-row-setting oui-justify-center oui-gap-1",
          label: "oui-text-xs oui-text-base-contrast-54",
        }}
      >
        <Flex justify={"start"} width={"100%"} gap={1}>
          <Text.collateral
            size="sm"
            dp={2}
            padding={false}
            visible={!props.hideAssets}
          >
            {props.freeCollateral}
          </Text.collateral>
          <Text size="sm">/</Text>
          <Text.collateral
            size="sm"
            dp={2}
            padding={false}
            visible={!props.hideAssets}
          >
            {props.totalCollateral}
          </Text.collateral>
        </Flex>
      </Statistic>
    </Grid>
  );
};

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
        "oui-text-base-contrast oui-m-2 oui-transition-all",
        disabled
          ? "oui-cursor-not-allowed oui-opacity-20"
          : "oui-cursor-pointer oui-opacity-100",
      )}
    />
  );
};

const LeverageInput: React.FC<PortfolioSheetState> = (props) => {
  const formatters = React.useMemo<InputFormatter[]>(
    () => [
      inputFormatter.numberFormatter,
      inputFormatter.currencyFormatter,
      inputFormatter.decimalPointFormatter,
    ],
    [],
  );
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "oui-w-full",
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
      )}
    >
      <IconButton
        Icon={ReduceIcon}
        onClick={props.onLeverageReduce}
        disabled={props.isReduceDisabled}
      />
      <Flex itemAlign="center" justify="center">
        <Input
          // {...props}
          value={props.value}
          id={id}
          autoComplete="off"
          classNames={{
            input: cn("oui-text-center"),
            root: cn(
              "oui-text-center",
              "oui-w-6",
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
        />
        <div className="oui-select-none">x</div>
      </Flex>
      <IconButton
        Icon={PlusIcon}
        onClick={props.onLeverageIncrease}
        disabled={props.isIncreaseDisabled}
      />
    </label>
  );
};

export const LeverageSelector: React.FC<PortfolioSheetState> = (props) => {
  const { value, onLeverageChange, onValueCommit } = props;
  return (
    <Flex itemAlign="center" justify="between" width={"100%"} mt={2}>
      {[1, 5, 10, 20, 50].map((option) => (
        <Flex
          key={option}
          itemAlign="center"
          justify="center"
          className={cn(
            `oui-box-border oui-h-control-md oui-cursor-pointer oui-rounded oui-border oui-border-solid oui-bg-clip-padding oui-px-3 oui-transition-all`,
            value === option
              ? "oui-border-primary oui-bg-base-6"
              : "oui-border-line-12",
          )}
          onClick={() => {
            onLeverageChange(option);
            onValueCommit(option);
          }}
        >
          <Flex
            itemAlign="center"
            justify="center"
            className={cn(`oui-h-3 oui-w-9 oui-select-none`)}
          >
            {option}x
          </Flex>
        </Flex>
      ))}
    </Flex>
  );
};

const Buttons: FC<PortfolioSheetState> = (props) => {
  const { t } = useTranslation();

  if (props.isMainAccount) {
    return (
      <Grid
        cols={props.hasSubAccount ? 3 : 2}
        rows={1}
        gap={3}
        className="oui-grid-rows-1"
        width={"100%"}
        pt={2}
      >
        <Button
          icon={<ArrowDownShortIcon color="white" opacity={0.8} />}
          size="lg"
          fullWidth
          onClick={props.onDeposit}
        >
          {t("common.deposit")}
        </Button>
        {props.hasSubAccount && (
          <Button
            icon={<ArrowLeftRightIcon color="white" opacity={0.8} />}
            color="gray"
            size="lg"
            onClick={props.onTransfer}
            data-testid="oui-testid-assetView-transfer-button"
          >
            <Text>{t("common.transfer")}</Text>
          </Button>
        )}
        <Button
          icon={<ArrowUpShortIcon color="white" opacity={0.8} />}
          size="lg"
          fullWidth
          className="oui-bg-base-4 hover:oui-bg-base-4/80"
          onClick={props.onWithdraw}
        >
          {t("common.withdraw")}
        </Button>
      </Grid>
    );
  }

  return (
    <Button
      fullWidth
      color="secondary"
      size="lg"
      onClick={props.onTransfer}
      data-testid="oui-testid-assetView-transfer-button"
    >
      <Text>{t("common.transfer")}</Text>
    </Button>
  );
};
