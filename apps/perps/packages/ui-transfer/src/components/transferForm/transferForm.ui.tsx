import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { tokenDisplayName } from "@paxeer-network/utils";
import { FC } from "react";
import { Trans, useTranslation } from "@paxeer-network/i18n";
import { Box, Button, Flex, textVariants, Text, cn } from "@paxeer-network/ui";
import { AuthGuard } from "@paxeer-network/ui-connector";
import { TransferVerticalIcon } from "../../icons";
import { AccountSelect } from "../accountSelect";
import { AvailableQuantity } from "../availableQuantity";
import { ExchangeDivider } from "../exchangeDivider";
import { QuantityInput } from "../quantityInput";
import { UnsettlePnlInfo } from "../unsettlePnlInfo";
import { TransferFormScriptReturn } from "./transferForm.script";

export type TransferFormProps = TransferFormScriptReturn;

export const TransferForm: FC<TransferFormProps> = (props) => {
  const { regionBlocked, regionReason } = useRegionBlock("deposit");
  const {
    networkId,
    disabled,
    onTransfer,
    quantity,
    onQuantityChange,
    amount,
    tokens,
    token,
    onTokenChange,
    maxQuantity,
    submitting,
    hintMessage,
    inputStatus,
    hasPositions,
    onSettlePnl,
    unsettledPnL,
    toAccountAsset,
    fromAccounts,
    toAccounts,
    fromAccount,
    onFromAccountChange,
    toAccount,
    onToAccountChange,
    onExchange,
  } = props;

  const { t } = useTranslation();

  const buttonSize = { initial: "md", lg: "lg" } as const;

  return (
    <Box id="oui-deposit-form" className={textVariants({ weight: "semibold" })}>
      <Box className="oui-mb-6 lg:oui-mb-8">
        <Text size="sm" intensity={80}>
          {t("transfer.internalTransfer.from")}
        </Text>
        <Box mt={2} mb={1}>
          <AccountSelect
            subAccounts={fromAccounts}
            value={fromAccount}
            onValueChange={onFromAccountChange}
          />
          <QuantityInput
            classNames={{
              root: "oui-mt-2",
            }}
            value={quantity}
            onValueChange={onQuantityChange}
            tokens={tokens}
            token={token}
            onTokenChange={onTokenChange}
            hintMessage={hintMessage}
            status={inputStatus}
          />
        </Box>
        <AvailableQuantity
          token={token}
          quantity={amount}
          maxQuantity={maxQuantity}
          onClick={() => {
            onQuantityChange(maxQuantity.toString());
          }}
        />
        <Box mx={2} mt={1}>
          <UnsettlePnlInfo
            unsettledPnl={unsettledPnL}
            hasPositions={hasPositions}
            onSettlePnl={onSettlePnl}
            tooltipContent={t("transfer.internalTransfer.unsettled.tooltip")}
            dialogContent={
              // @ts-ignore
              <Trans i18nKey="transfer.internalTransfer.settlePnl.description" />
            }
          />
        </Box>

        <ExchangeDivider
          icon={
            <TransferVerticalIcon
              // TODO: determines if the current paxeer-network key is the main account
              // className={cn(
              //   isMainAccount
              //     ? "oui-cursor-pointer oui-text-primary"
              //     : " oui-cursor-not-allowed oui-text-base-contrast-20",
              // )}
              // onClick={isMainAccount ? onExchange : undefined}
              className={cn(
                "oui-size-control-sm oui-shrink-0 oui-cursor-pointer oui-rounded-full oui-p-1.5",
                "oui-border oui-border-line-12 oui-bg-base-6 oui-text-primary",
                "[[data-oui-theme=light]_&]:oui-bg-base-10",
                "hover:oui-bg-base-5",
              )}
              onClick={onExchange}
            />
          }
        />

        <Text size="sm" intensity={80}>
          {t("transfer.internalTransfer.to")}
        </Text>
        <Box mt={2}>
          <AccountSelect
            subAccounts={toAccounts}
            value={toAccount}
            onValueChange={onToAccountChange}
          />
          <Flex
            className={cn(
              "oui-mt-2 oui-h-control-sm oui-text-base-contrast-54 oui-bg-base-6",
              "oui-rounded [[data-oui-theme=light]_&]:oui-bg-base-10",
            )}
            justify="between"
            itemAlign="center"
            px={3}
          >
            <Text size="xs">
              {t("transfer.internalTransfer.currentAssetValue")}
            </Text>
            <Text.numeral
              size="xs"
              intensity={54}
              unit={` ${tokenDisplayName(token.symbol)}`}
              dp={token?.precision}
              padding={false}
            >
              {toAccountAsset}
            </Text.numeral>
          </Flex>
        </Box>
      </Box>

      <Flex justify="center">
        <Box className="oui-w-full lg:oui-w-auto lg:oui-min-w-48">
          <AuthGuard
            networkId={networkId}
            buttonProps={{
              fullWidth: true,
              size: buttonSize,
            }}
          >
            <Button
              fullWidth
              disabled={disabled || regionBlocked}
              loading={submitting}
              size={buttonSize}
              onClick={onTransfer}
            >
              {regionBlocked ? regionReason : t("common.transfer")}
            </Button>
          </AuthGuard>
        </Box>
      </Flex>
    </Box>
  );
};
