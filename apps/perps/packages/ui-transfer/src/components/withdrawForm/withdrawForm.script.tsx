import {
  classifyError,
  errorMessageForDisplay,
} from "@paxeer-network/paxeer-backend/core/errors/classify";
import { tokenDisplayName } from "@paxeer-network/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { ethers } from "ethers";
import {
  useAccount,
  useAssetsHistory,
  useChains,
  useConfig,
  useEventEmitter,
  useLocalStorage,
  useMaxWithdrawal,
  useMemoizedFn,
  useWalletConnector,
  useWalletTopic,
  useWithdraw,
} from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { useAppContext } from "@paxeer-network/react-app";
import {
  API,
  AccountStatusEnum,
  AssetHistorySideEnum,
  AssetHistoryStatusEnum,
  isWalletChainChangePendingResult,
  NetworkId,
} from "@paxeer-network/types";
import { cue, toast } from "@paxeer-network/ui";
import { useAuthGuard } from "@paxeer-network/ui-connector";
import {
  Decimal,
  int2hex,
  praseChainIdToNumber,
  toNonExponential,
} from "@paxeer-network/utils";
import { InputStatus, WithdrawTo } from "../../types";
import { CurrentChain } from "../../types";
import { isRobinhoodChain } from "../reverseConvert/policy";
import { useSettlePnl } from "../unsettlePnlInfo/useSettlePnl";
import { useVaultBalance } from "./hooks/useVaultBalance";
import { useWithdrawAccountId } from "./hooks/useWithdrawAccountId";
import { useWithdrawFee } from "./hooks/useWithdrawFee";
import { useWithdrawLTV } from "./hooks/useWithdrawLTV";
import { useWithdrawToken } from "./hooks/useWithdrawToken";

export const validateWalletAddress = (
  address: string,
): { valid: boolean; network?: "EVM" | "SOL" } => {
  if (ethers.isAddress(address)) {
    return { valid: true, network: "EVM" };
  }

  try {
    const pubKey = new PublicKey(address);
    if (PublicKey.isOnCurve(pubKey.toBytes())) {
      return { valid: true, network: "SOL" };
    }
  } catch {}

  return { valid: false };
};

export type WithdrawFormScriptReturn = ReturnType<typeof useWithdrawFormScript>;

const markPrice = 1;

function withdrawalErrorCode(error: unknown) {
  const code = classifyError(error).code;
  // An estimator's nested RPC error cannot be a wallet decision.
  if (code === "RPC_SUBMISSION_TIMEOUT" || code === "WALLET_USER_REJECTED")
    return code;
  for (let depth = 0; depth < 12 && error; depth++) {
    if (typeof error !== "object" || !("cause" in error)) break;
    error = error.cause;
    if (classifyError(error).code === "WALLET_USER_REJECTED")
      return "WALLET_USER_REJECTED";
  }
  return code;
}

export type WithdrawFormScriptOptions = {
  close?: () => void;
};

export const useWithdrawFormScript = (options: WithdrawFormScriptOptions) => {
  const { t } = useTranslation();
  const [crossChainTrans, setCrossChainTrans] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [assetHistory] = useAssetsHistory(
    {
      page: 1,
      pageSize: 1,
      side: AssetHistorySideEnum.WITHDRAW,
      status: AssetHistoryStatusEnum.PENDING_REBALANCE,
    },
    // update when withdraw status changed
    {
      shouldUpdateOnWalletChanged: (data) =>
        data.side === AssetHistorySideEnum.WITHDRAW,
    },
  );

  const config = useConfig();

  const brokerName = config.get("brokerName");
  const networkId = config.get("networkId") as NetworkId;

  const ee = useEventEmitter();

  const [quantity, setQuantity] = useState<string>("");
  const [inputStatus, setInputStatus] = useState<InputStatus>("default");
  const [hintMessage, setHintMessage] = useState<string>();

  const [withdrawTo, setWithdrawTo] = useState<WithdrawTo>(WithdrawTo.Wallet);

  const { wrongNetwork, widgetConfigs } = useAppContext();
  const { account, state } = useAccount();

  const [chains, { findByChainId }] = useChains(networkId, {
    filter: (chain: any) =>
      chain.network_infos?.bridge_enable || chain.network_infos?.bridgeless,
  });

  const [linkDeviceStorage] = useLocalStorage("paxeerNetwork_link_device", {});

  const {
    connectedChain,
    wallet,
    setChain: switchChain,
    settingChain,
  } = useWalletConnector();

  const isLoggedIn = useAuthGuard();

  const [pendingTokenSymbol, setPendingTokenSymbol] = useState<
    string | undefined
  >();

  const currentChain = useMemo(() => {
    // if (!connectedChain) return null;

    const chainId = connectedChain
      ? praseChainIdToNumber(connectedChain.id)
      : Number.parseInt(linkDeviceStorage?.chainId);

    if (!chainId) {
      return null;
    }

    const chain = findByChainId(chainId);

    return {
      ...connectedChain,
      id: chainId,
      info: chain!,
    } as CurrentChain;
  }, [findByChainId, connectedChain, linkDeviceStorage]);

  const {
    sourceToken,
    onSourceTokenChange: _OnSourceTokenChange,
    sourceTokens,
    isTokenSupportedOnChain,
  } = useWithdrawToken({
    currentChain,
    withdrawTo,
  });

  const isRobinhoodWithdrawal =
    withdrawTo === WithdrawTo.Wallet && isRobinhoodChain(currentChain?.id);
  const availableUSDC = useMaxWithdrawal("USDC");
  useEffect(() => {
    setQuantity("");
  }, [currentChain?.id, withdrawTo, sourceToken?.symbol]);

  const onSourceTokenChange = useMemoizedFn((token: API.TokenInfo) => {
    setQuantity("");
    _OnSourceTokenChange(token);
    setPendingTokenSymbol(token.symbol);
  });

  const tokenChains = useMemo(() => {
    if (!chains) return [];

    const list = chains.map((chain) => {
      const isSupported = chain.token_infos?.some(
        (token) => token.symbol === sourceToken?.symbol,
      );

      return {
        ...chain.network_infos,
        isSupported,
      };
    });

    // Put supported chains on top, unsupported ones at the bottom
    list.sort((a, b) => {
      const aSupported = !!a.isSupported;
      const bSupported = !!b.isSupported;
      if (aSupported === bSupported) return 0;
      return aSupported ? -1 : 1;
    });

    return list;
  }, [chains, sourceToken?.symbol]);

  const enableWithdrawToExternalWallet =
    widgetConfigs?.withdraw?.enableWithdrawToExternalWallet ?? false;

  const { walletName, address } = useMemo(
    () => ({
      walletName: wallet?.label,
      address: wallet?.accounts?.[0].address,
    }),
    [wallet],
  );

  const [externalWallets, setExternalWallets] = useLocalStorage<
    { address: string; network?: "EVM" | "SOL" }[]
  >("paxeerNetwork_external_wallets", []);

  const [selectedWalletAddress, setSelectedWalletAddress] = useState<string>();

  useEffect(() => {
    setSelectedWalletAddress(undefined);
  }, [currentChain?.namespace]);

  useEffect(() => {
    if (address && !selectedWalletAddress) {
      setSelectedWalletAddress(address);
    }
  }, [address, selectedWalletAddress]);

  const onSelectWallet = (address: string) => {
    setSelectedWalletAddress(address);
  };

  const onAddExternalWallet = (addr: string, network?: "EVM" | "SOL") => {
    const normalizedAddr = addr.trim();
    if (!normalizedAddr) return;

    const connectedAddress = address?.trim();
    if (
      connectedAddress &&
      connectedAddress.toLowerCase() === normalizedAddr.toLowerCase()
    ) {
      setSelectedWalletAddress(normalizedAddr);
      return;
    }

    const exists = (externalWallets || []).some((w: { address: string }) => {
      return w.address?.trim().toLowerCase() === normalizedAddr.toLowerCase();
    });

    if (!exists) {
      setExternalWallets([
        ...(externalWallets || []),
        { address: normalizedAddr, network },
      ]);
    }

    setSelectedWalletAddress(normalizedAddr);
  };

  const onQuantityChange = (qty: string) => {
    setQuantity(qty);
  };

  const amount = useMemo(() => {
    return new Decimal(quantity || 0).mul(markPrice).toNumber();
  }, [quantity, markPrice]);

  const { withdraw, maxAmount, unsettledPnL } = useWithdraw({
    token: sourceToken?.symbol,
    decimals: sourceToken?.token_decimal,
  });

  const qtyGreaterThanMaxAmount = useMemo<boolean>(() => {
    if (!quantity || Number.isNaN(quantity)) {
      return false;
    }
    if (!maxAmount || Number.isNaN(maxAmount)) {
      return true;
    }
    return new Decimal(quantity).gt(maxAmount);
  }, [quantity, maxAmount]);

  const {
    vaultBalanceList,
    qtyGreaterThanVault,
    crossChainWithdraw,
    vaultBalanceMessage,
  } = useVaultBalance({
    currentChain,
    sourceToken,
    withdrawTo,
    quantity,
    qtyGreaterThanMaxAmount,
  });

  const withdrawAccountIdState = useWithdrawAccountId({
    token: sourceToken?.symbol!,
    decimals: sourceToken?.token_decimal!,
    quantity,
    setQuantity,
    close: options.close,
    setLoading,
  });

  const checkIsBridgeless = useMemo(() => {
    if (wrongNetwork) {
      return false;
    }
    if (!currentChain) {
      return false;
    }
    if (networkId === "testnet") {
      return true;
    }
    if (!currentChain.info) {
      return false;
    }
    if (
      !currentChain.info.network_infos ||
      !currentChain.info.network_infos.bridgeless
    ) {
      return false;
    }
    return true;
  }, [currentChain, wrongNetwork]);

  const cleanData = () => {
    setQuantity("");
  };

  const onChainChange = useCallback(
    async (chain: API.NetworkInfos) => {
      const chainInfo = findByChainId(chain.chain_id);

      if (
        !chainInfo ||
        chainInfo.network_infos?.chain_id === currentChain?.id
      ) {
        return Promise.resolve();
      }

      return switchChain?.({
        chainId: int2hex(Number(chainInfo.network_infos?.chain_id)),
      })
        .then((switched) => {
          if (isWalletChainChangePendingResult(switched)) {
            return;
          }
          if (switched) {
            toast.success(t("connector.networkSwitched"));
            // clean input value
            cleanData();
          } else {
            toast.error(t("connector.switchChain.failed"));
          }
        })
        .catch((error) => {
          toast.error(`${t("connector.switchChain.failed")}: ${errorMessageForDisplay(error)}`);
        });
    },
    [currentChain, switchChain, findByChainId, t],
  );

  useEffect(() => {
    if (!pendingTokenSymbol || !sourceTokens || sourceTokens.length === 0) {
      return;
    }

    const matchedToken = sourceTokens.find(
      (token) => token.symbol === pendingTokenSymbol,
    );
    if (matchedToken) {
      onSourceTokenChange(matchedToken);
    }
  }, [pendingTokenSymbol, sourceTokens, onSourceTokenChange, currentChain]);

  const [withdrawError, setWithdrawError] = useState<string>();
  const [slowWithdrawal, setSlowWithdrawal] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    // A late failure belongs to the submitted details, never to an edit.
    revision.current++;
    setWithdrawError(undefined);
  }, [
    quantity,
    sourceToken?.symbol,
    currentChain?.id,
    withdrawTo,
    selectedWalletAddress,
    address,
    withdrawAccountIdState.toAccountId,
  ]);

  useEffect(() => {
    if (!loading || withdrawTo !== WithdrawTo.Wallet) {
      setSlowWithdrawal(false);
      return;
    }
    const timer = setTimeout(() => setSlowWithdrawal(true), 3000);
    return () => clearTimeout(timer);
  }, [loading, withdrawTo]);

  const onWithdraw = async () => {
    if (
      disabled ||
      loading ||
      !sourceToken ||
      (isRobinhoodWithdrawal && sourceToken.symbol !== "USDG")
    ) {
      return;
    }
    if (inputStatus !== "default") {
      return;
    }

    cue("confirm");
    const submitted = ++revision.current;
    setWithdrawError(undefined);
    setLoading(true);
    return withdraw({
      amount: quantity,
      token: sourceToken?.symbol!,
      chainId: currentChain?.id!,
      allowCrossChainWithdraw: crossChainWithdraw,
      receiver: selectedWalletAddress,
    })
      .then((res) => {
        toast.success(t("transfer.withdraw.requested"));
        ee.emit("withdraw:requested");
        options.close?.();
        setQuantity("");
      })
      .catch((e) => {
        const code = withdrawalErrorCode(e);
        if (code === "WALLET_USER_REJECTED") {
          toast.error(t("transfer.rejectTransaction"));
          return;
        }
        if (
          e?.message?.includes(
            "Signing off chain messages with Ledger is not yet supported",
          )
        ) {
          ee.emit("wallet:sign-message-with-ledger-error", {
            message: e.message,
            userAddress: account.address,
          });
          return;
        }

        const message =
          code === "RPC_SUBMISSION_TIMEOUT"
            ? t("transfer.withdraw.networkTimeout")
            : errorMessageForDisplay(e);
        toast.error(message);
        if (revision.current === submitted) setWithdrawError(message);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const fee = useWithdrawFee({
    crossChainWithdraw,
    currentChain,
    networkId,
    token: sourceToken?.symbol!,
    withdrawTo,
  });

  const minAmountWarningMessage = useMemo(() => {
    const minAmount = new Decimal(
      sourceToken?.minimum_withdraw_amount ?? 0,
    ).add(fee);

    if (quantity && new Decimal(quantity).lt(minAmount)) {
      return t("transfer.withdraw.minAmount.error", {
        minAmount: toNonExponential(minAmount.toNumber()),
        currency: sourceToken?.symbol,
      });
    }
  }, [quantity, sourceToken?.minimum_withdraw_amount, fee, t]);

  const showQty = useMemo(() => {
    if (!quantity) {
      return "";
    }

    const value = new Decimal(quantity).sub(fee ?? 0);
    if (value.isNegative()) {
      return "";
    }
    return toNonExponential(value.toNumber());
  }, [fee, quantity]);

  const isTokenUnsupported = useMemo(() => {
    if (
      withdrawTo !== WithdrawTo.Wallet ||
      !currentChain ||
      !sourceToken?.symbol
    ) {
      return false;
    }
    return !isTokenSupportedOnChain(sourceToken.symbol);
  }, [withdrawTo, currentChain, sourceToken?.symbol, isTokenSupportedOnChain]);

  useEffect(() => {
    if (isTokenUnsupported && sourceToken?.symbol) {
      setInputStatus("error");
      setHintMessage(
        t("transfer.withdraw.unsupported.token", {
          token: tokenDisplayName(sourceToken.symbol),
        }),
      );
      return;
    }

    if (!quantity) {
      setInputStatus("default");
      setHintMessage("");
      return;
    }
    const qty = new Decimal(quantity ?? 0);
    if (unsettledPnL < 0) {
      if (qty.gt(maxAmount)) {
        setInputStatus("error");
        setHintMessage(t("transfer.insufficientBalance"));
      } else {
        setInputStatus("default");
        setHintMessage("");
      }
    }
  }, [
    quantity,
    maxAmount,
    unsettledPnL,
    crossChainTrans,
    isTokenUnsupported,
    sourceToken?.symbol,
    t,
  ]);

  const disabled =
    !sourceToken ||
    crossChainTrans ||
    !quantity ||
    Number(quantity) === 0 ||
    ["error", "warning"].includes(inputStatus) ||
    (withdrawTo === WithdrawTo.Account &&
      !withdrawAccountIdState.toAccountId) ||
    qtyGreaterThanMaxAmount ||
    qtyGreaterThanVault ||
    !!minAmountWarningMessage ||
    isTokenUnsupported;

  useEffect(() => {
    setCrossChainTrans(!!assetHistory?.length);
  }, [assetHistory?.length]);

  // it need to use useMemoizedFn wrap ,otherwise crossChainTrans and assetHistory will be first render data
  const handleWalletTopic = useMemoizedFn((data: any) => {
    if (!crossChainTrans) {
      return;
    }
    const txId = assetHistory?.[0]?.tx_id;
    const { trxId, transStatus } = data;
    if (trxId === txId && transStatus === "COMPLETED") {
      setCrossChainTrans(false);
    }
  });

  useWalletTopic({
    onMessage: handleWalletTopic,
  });

  const { hasPositions, onSettlePnl } = useSettlePnl();

  const { currentLTV, nextLTV, ltvWarningMessage } = useWithdrawLTV({
    token: sourceToken?.symbol!,
    quantity,
  });

  const warningMessage =
    ltvWarningMessage || minAmountWarningMessage || vaultBalanceMessage;

  const filteredVaultBalanceList = useMemo(() => {
    if (withdrawTo === WithdrawTo.Account) {
      return [];
    }
    return vaultBalanceList?.filter(
      (item) => Number.parseInt(item.chain_id) === currentChain?.id,
    );
  }, [vaultBalanceList, currentChain, withdrawTo]);

  const onSwitchToSupportedNetwork = useMemoizedFn(async () => {
    if (!tokenChains || tokenChains.length === 0) return;

    const targetNetwork =
      tokenChains.find((item) => item.isSupported) ?? tokenChains[0];

    await onChainChange(targetNetwork);
  });

  return {
    isRobinhoodWithdrawal,
    availableUSDC,
    walletName,
    address,
    quantity,
    onQuantityChange,
    sourceToken,
    onSourceTokenChange,
    sourceTokens,
    inputStatus,
    hintMessage,
    amount,
    balanceRevalidating: false,
    maxQuantity: maxAmount,
    disabled,
    loading,
    withdrawError,
    slowWithdrawal: loading && slowWithdrawal,
    unsettledPnL,
    wrongNetwork,
    settingChain,
    tokenChains,
    currentChain,
    onChainChange,
    onWithdraw,
    fee,
    crossChainWithdraw,
    crossChainTrans,
    showQty,
    networkId,
    checkIsBridgeless,
    hasPositions,
    onSettlePnl,
    brokerName,
    qtyGreaterThanMaxAmount,
    vaultBalanceList,
    ...withdrawAccountIdState,
    withdrawTo,
    setWithdrawTo,
    currentLTV,
    nextLTV,
    warningMessage,

    isLoggedIn,
    isTokenUnsupported,
    onSwitchToSupportedNetwork,

    enableWithdrawToExternalWallet,
    externalWallets,
    selectedWalletAddress: selectedWalletAddress || address,
    onSelectWallet,
    onAddExternalWallet,
    setExternalWallets,
    isEnableTrading:
      state.status >= AccountStatusEnum.EnableTrading ||
      state.status === AccountStatusEnum.EnableTradingWithoutConnected,
  };
};
