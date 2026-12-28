import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { FC, useState } from "react";
import { Trans, useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  modal,
  useScreen,
  Flex,
  Text,
  textVariants,
  Tabs,
  TabPanel,
  ArrowLeftRightIcon,
  WalletIcon,
} from "@paxeer-network/ui";
import { WithdrawTo } from "../../types";
import { LtvWidget } from "../LTV";
import { TextAreaInput } from "../accountIdInput";
import { AvailableQuantity } from "../availableQuantity";
import { BrokerWallet } from "../brokerWallet";
import { ChainSelect } from "../chainSelect";
import { ExchangeDivider } from "../exchangeDivider";
import { QuantityInput } from "../quantityInput";
import {
  ReverseConvertDialogId,
  ReverseConvertSheetId,
} from "../reverseConvert/reverseConvert.widget";
import { UnsettlePnlInfo } from "../unsettlePnlInfo";
import { WithdrawAction } from "../withdrawAction";
import { WithdrawWarningMessage } from "../withdrawWarningMessage";
import { AddWalletDialog } from "./addWalletDialog";
import { WalletSelector } from "./walletSelector";
import { WithdrawFormScriptReturn } from "./withdrawForm.script";

export type WithdrawFormProps = WithdrawFormScriptReturn;

export const WithdrawForm: React.FC<WithdrawFormProps> = (props) => {
  const {
    address,
    walletName,
    loading,
    disabled,
    quantity,
    onQuantityChange,
    sourceToken,
    amount,
    maxQuantity,
    tokenChains,
    currentChain,
    fee,
    settingChain,
    crossChainTrans,
    checkIsBridgeless,
    withdrawTo,
    sourceTokens,
    onSourceTokenChange,
    vaultBalanceList,
    qtyGreaterThanMaxAmount,
    isTokenUnsupported,
    onSwitchToSupportedNetwork,
    externalWallets,
    selectedWalletAddress,
    onSelectWallet,
    onAddExternalWallet,
    isEnableTrading,
    enableWithdrawToExternalWallet,
  } = props;

  const { t } = useTranslation();
  const { isMobile } = useScreen();
  const feedback =
    props.withdrawError ||
    (props.slowWithdrawal && t("transfer.withdraw.inProgress"));
  const [addWalletOpen, setAddWalletOpen] = useState(false);

  const handleAddExternalWallet = (
    address: string,
    network?: "EVM" | "SOL",
  ) => {
    onAddExternalWallet?.(address, network);
  };

  const { regionBlocked, regionReason } = useRegionBlock(withdrawTo === WithdrawTo.Account ? "deposit" : "withdraw");
  const internalWithdrawPanel = (
    <TabPanel
      title={t("transfer.withdraw.otherAccount", {
        brokerName: props.brokerName,
      })}
      value={WithdrawTo.Account}
    >
      <TextAreaInput
        label={t("common.accountId")}
        value={props.toAccountId}
        onChange={props.setToAccountId}
        status={props.toAccountIdInputStatus}
        hintMessage={props.toAccountIdHintMessage}
        disabled={!props.isLoggedIn}
        placeholder={t("transfer.withdraw.accountIdOrAddress.placeholder")}
        enableAccountLookup
        accountInfo={props.toAccountInfo}
        accountDropdownOpen={props.toAccountInfoDropdownOpen}
        setAccountDropdownOpen={props.setToAccountInfoDropdownOpen}
      />
      <Box mt={2} mb={1} px={1}>
        <Text size="xs" weight="regular" intensity={54}>
          {t("transfer.withdraw.accountIdOrAddress.hint")}
        </Text>
      </Box>
    </TabPanel>
  );

  return (
    <Box
      id="oui-withdraw-form"
      className={textVariants({ weight: "semibold" })}
    >
      <Box className={feedback ? "oui-mb-1" : "oui-mb-6 lg:oui-mb-8"}>
        <BrokerWallet />
        <Box mt={4} mb={2}>
          <QuantityInput
            value={quantity}
            onValueChange={onQuantityChange}
            token={sourceToken}
            tokens={sourceTokens}
            onTokenChange={onSourceTokenChange}
            status={props.inputStatus}
            hintMessage={props.hintMessage}
            hintSuffix={
              isTokenUnsupported ? (
                <button
                  type="button"
                  onClick={onSwitchToSupportedNetwork}
                  className="oui-inline-flex oui-items-center oui-gap-1 oui-text-xs oui-font-semibold oui-text-primary"
                >
                  {t("common.switch")}
                  <ArrowLeftRightIcon
                    size={16}
                    className="oui-text-primary"
                    opacity={1}
                  />
                </button>
              ) : undefined
            }
            vaultBalanceList={vaultBalanceList}
            testId="oui-testid-withdraw-dialog-quantity-input"
            displayType="vaultBalance"
            disabled={!props.isLoggedIn}
          />
        </Box>
        <AvailableQuantity
          token={sourceToken}
          quantity={amount}
          maxQuantity={maxQuantity.toString()}
          loading={props.balanceRevalidating}
          onClick={() => {
            onQuantityChange(maxQuantity.toString());
          }}
          tooltipContent={t("transfer.withdraw.available.tooltip", {
            amount: maxQuantity.toString(),
          })}
        />
        {props.isRobinhoodWithdrawal && (
          <Flex
            justify="end"
            gap={1}
            mt={2}
            className="oui-flex-wrap oui-text-xs oui-font-normal oui-text-base-contrast-54"
          >
            <Trans
              i18nKey="transfer.reverseConvert.available"
              values={{ amount: props.availableUSDC }}
              components={[
                <Text.numeral key="amount" dp={2} padding>
                  {props.availableUSDC}
                </Text.numeral>,
              ]}
            />
            <button
              type="button"
              className="oui-text-primary"
              disabled={!props.isLoggedIn || !sourceToken}
              onClick={() => {
                void modal.show(
                  isMobile ? ReverseConvertSheetId : ReverseConvertDialogId,
                );
              }}
            >
              {t("transfer.reverseConvert.action")}
            </button>
          </Flex>
        )}
        <Box mx={1} mt={2}>
          <UnsettlePnlInfo
            unsettledPnl={props.unsettledPnL}
            hasPositions={props.hasPositions}
            onSettlePnl={props.onSettlePnl}
            tooltipContent={t("settle.unsettled.tooltip")}
            dialogContent={<Trans i18nKey="settle.settlePnl.description" />}
          />
        </Box>
        <ExchangeDivider />
        <Tabs
          value={withdrawTo}
          onValueChange={props.setWithdrawTo as (tab: string) => void}
          variant="contained"
          size="md"
          classNames={{
            tabsList: "oui-px-0 oui-w-full [&>*]:oui-flex-1 [&>*]:oui-min-w-0",
            trigger: "!oui-h-auto oui-self-stretch oui-min-h-11 oui-py-1 [&>span]:oui-min-w-0 [&>span]:oui-whitespace-normal [&>span]:oui-break-words [&>span]:oui-leading-tight",
            tabsContent: "oui-pt-4",
          }}
        >
          <TabPanel
            title={t("transfer.web3Wallet.my")}
            icon={
              props.walletName ? (
                <WalletIcon size={"xs"} name={props.walletName ?? ""} />
              ) : undefined
            }
            value={WithdrawTo.Wallet}
          >
            {isEnableTrading && enableWithdrawToExternalWallet && (
              <WalletSelector
                connectedWallet={
                  address
                    ? {
                        name: walletName || t("common.wallet"),
                        address,
                        namespace: currentChain?.namespace,
                      }
                    : undefined
                }
                externalWallets={externalWallets || []}
                selectedAddress={selectedWalletAddress ?? ""}
                onSelect={onSelectWallet}
                onAddExternalWallet={() => setAddWalletOpen(true)}
              />
            )}
            <Box mb={2}>
              <ChainSelect
                chains={tokenChains}
                value={currentChain!}
                onValueChange={props.onChainChange}
                wrongNetwork={props.wrongNetwork}
                loading={settingChain}
                disabled={!props.isLoggedIn}
              />
            </Box>
            <QuantityInput
              classNames={{
                root: "oui-mt-1 oui-h-control-xl oui-rounded",
              }}
              token={sourceToken}
              value={props.showQty}
              readOnly
              showDisplayName
            />
          </TabPanel>
          {internalWithdrawPanel}
        </Tabs>
        <Box mt={3} px={1}>
          <LtvWidget
            showDiff={typeof quantity !== "undefined" && Number(quantity) > 0}
            currentLtv={props.currentLTV}
            nextLTV={props.nextLTV}
          />
        </Box>
        <Flex direction="column" gapY={1} px={1} py={2} itemAlign="start">
          <Text size="xs" weight="regular" intensity={54}>
            {t("common.fee")}
            {withdrawTo === WithdrawTo.Wallet ? " ≈ " : " = "}
            <Text size="xs" weight="semibold" intensity={98}>
              {fee}
            </Text>
          </Text>
        </Flex>
      </Box>
      <WithdrawWarningMessage
        checkIsBridgeless={checkIsBridgeless}
        crossChainTrans={crossChainTrans}
        qtyGreaterThanMaxAmount={qtyGreaterThanMaxAmount}
        message={props.warningMessage}
      />
      <div
        className={
          isMobile && feedback
            ? "oui-sticky oui-bottom-0 oui-z-10 oui-bg-base-8"
            : undefined
        }
      >
        {feedback && (
          <div
            role={props.withdrawError ? "alert" : "status"}
            className="oui-mb-2 oui-max-h-16 oui-min-w-0 oui-overflow-y-auto oui-whitespace-normal oui-break-words oui-rounded oui-bg-warning-darken/10 oui-px-3 oui-py-2 oui-text-start oui-text-xs oui-font-normal oui-text-warning-darken"
          >
            {feedback}
          </div>
        )}
        <Flex justify="center">
          {regionBlocked && <span>{regionReason}</span>}
          <WithdrawAction
            checkIsBridgeless={checkIsBridgeless}
            networkId={props.networkId}
            disabled={disabled || regionBlocked}
            loading={loading}
            onWithdraw={props.onWithdraw}
            crossChainWithdraw={props.crossChainWithdraw}
            currentChain={currentChain}
            address={address}
            quantity={quantity}
            fee={fee}
            withdrawTo={withdrawTo}
            onTransfer={props.onTransfer}
          />
        </Flex>
      </div>
      {enableWithdrawToExternalWallet && (
        <AddWalletDialog
          open={addWalletOpen}
          onOpenChange={setAddWalletOpen}
          onConfirm={handleAddExternalWallet}
          chain={currentChain}
        />
      )}
    </Box>
  );
};
