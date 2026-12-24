import React, { FC, useEffect, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Button,
  Checkbox,
  CloseIcon,
  cn,
  Flex,
  PopoverContent,
  PopoverRoot,
  PopoverTrigger,
  SimpleSheet,
  Text,
  useScreen,
} from "@paxeer-network/ui";
import type { CloseAllPositionsState } from "./closeAllPositions.script";
import { CloseType } from "./closeAllPositions.script";

export type CloseAllPositionsProps = CloseAllPositionsState & {
  className?: string;
  style?: React.CSSProperties;
};

export const CloseAllPositions: FC<CloseAllPositionsProps> = (props) => {
  const {
    confirmAndCloseAll,
    hasOpenPositions,
    isClosing,
    className,
    style,
    symbol,
  } = props;
  const { t } = useTranslation();
  const { isMobile } = useScreen();
  const [open, setOpen] = useState(false);
  const [slow, setSlow] = useState(false);
  const [walletRequested, setWalletRequested] = useState(false);
  useEffect(() => {
    if (!isClosing) {
      setSlow(false);
      setWalletRequested(false);
      return;
    }
    const onWalletRequested = () => setWalletRequested(true);
    window.addEventListener(
      "paxeer-network:wallet-requested",
      onWalletRequested,
    );
    const timer = setTimeout(() => setSlow(true), 4_000);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(
        "paxeer-network:wallet-requested",
        onWalletRequested,
      );
    };
  }, [isClosing]);
  const [selectedCloseType, setSelectedCloseType] = useState<CloseType>(
    CloseType.ALL,
  );

  const radioRow = (label: string, value: CloseType) => {
    return (
      <Flex
        justify={"start"}
        itemAlign="center"
        gap={2}
        className="oui-h-control-md oui-w-full oui-cursor-pointer"
        onClick={() => setSelectedCloseType(value)}
      >
        <Checkbox
          variant="radio"
          color="white"
          checked={selectedCloseType === value}
        />
        <Text
          size={isMobile ? "xs" : "2xs"}
          weight="semibold"
          className="oui-text-sm oui-text-base-contrast-80"
        >
          {label}
        </Text>
      </Flex>
    );
  };

  if (symbol !== undefined) {
    return <></>;
  }

  const handleConfirm = async () => {
    const ok = await confirmAndCloseAll(selectedCloseType);
    if (ok) setOpen(false);
  };

  const bodyContent = (
    <Flex direction="column" gap={4} className="oui-w-full">
      <Text size={isMobile ? "xs" : "2xs"} intensity={54}>
        {t("positions.closeAll.popover.desc")}
      </Text>
      <Flex direction="column" gap={0} className="oui-w-full">
        {radioRow(t("positions.closeAll.optionAll"), CloseType.ALL)}
        {radioRow(t("positions.closeAll.optionProfit"), CloseType.PROFIT)}
        {radioRow(t("positions.closeAll.optionLoss"), CloseType.LOSS)}
      </Flex>
      <Flex gap={2} className="oui-justify-end oui-w-full">
        <Button
          variant="outlined"
          color="secondary"
          size={isMobile ? "lg" : "md"}
          onClick={() => setOpen(false)}
          fullWidth
        >
          {t("common.cancel")}
        </Button>
        <Button
          variant="contained"
          color="danger"
          size={isMobile ? "lg" : "md"}
          loading={isClosing}
          onClick={handleConfirm}
          fullWidth
        >
          {t("common.confirm")}
        </Button>
        {isClosing && !walletRequested && (
          <Text className="oui-text-xs oui-text-base-contrast-54">
            {t(slow ? "orderEntry.networkSlow" : "orderEntry.networkWaiting")}
          </Text>
        )}
      </Flex>
    </Flex>
  );

  const triggerButton = (
    <Button
      disabled={!hasOpenPositions || isClosing}
      loading={isClosing}
      variant="outlined"
      color="danger"
      size="sm"
      className={cn("disabled:oui-bg-transport", className)}
      style={style}
      onClick={isMobile ? () => setOpen(true) : undefined}
    >
      {t("positions.closeAll")}
    </Button>
  );

  if (isMobile) {
    return (
      <>
        {triggerButton}
        <SimpleSheet
          open={open}
          onOpenChange={setOpen}
          title={t("positions.closeAll")}
        >
          {bodyContent}
        </SimpleSheet>
      </>
    );
  }

  return (
    <PopoverRoot open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="oui-w-screen oui-max-w-md oui-rounded-lg oui-p-6 oui-shadow-lg"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <Flex direction="column" gap={4} className="oui-w-full">
          <Flex itemAlign="center" justify="between" className="oui-w-full">
            <Text size="lg" weight="semibold" intensity={98}>
              {t("positions.closeAll")}
            </Text>
            <button
              onClick={() => setOpen(false)}
              className="oui-flex oui-size-8 oui-shrink-0 oui-items-center oui-justify-center oui-rounded-full oui-bg-base-6 oui-text-base-contrast-54 hover:oui-bg-base-5 hover:oui-text-base-contrast transition-colors oui-cursor-pointer"
            >
              <CloseIcon size={16} color="inherit" opacity={1} />
            </button>
          </Flex>
          {bodyContent}
        </Flex>
      </PopoverContent>
    </PopoverRoot>
  );
};
