import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { PauseWarning } from "@paxeer-network/ui/marketPause";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import React, { useMemo } from "react";
import { i18n } from "@paxeer-network/i18n";
import { useTranslation } from "@paxeer-network/i18n";
import { API } from "@paxeer-network/types";
import {
  registerSimpleDialog,
  SimpleDialog,
  useModal,
} from "@paxeer-network/ui";
import { useReversePositionScript } from "./reversePosition.script";
import { ReversePosition } from "./reversePosition.ui";

export type ReversePositionWidgetProps = {
  position: API.PositionExt | API.PositionTPSLExt;
  close?: () => void;
  resolve?: (value?: any) => void;
  reject?: (reason?: any) => void;
};

export const ReversePositionWidget: React.FC<ReversePositionWidgetProps> = (
  props,
) => {
  const { position, close, resolve, reject } = props;
  const { t } = useTranslation();
  const { visible, hide, onOpenChange } = useModal();

  const state = useReversePositionScript({
    position,
    onSuccess: () => {
      resolve?.(true);
      hide();
    },
    onError: (error: any) => {
      reject?.(error);
      hide();
    },
  });

  const { regionBlocked, regionReason } = useRegionBlock("open");
  const pause = useMarketPause(position.symbol);
  const actions = useMemo(() => {
    // Disable confirm button when validation error exists (highest priority)
    const hasValidationError = !!state.validationError;

    return {
      primary: {
        label: regionBlocked ? regionReason : t("common.confirm"),
        onClick: async () => {
          try {
            const result = await state.reversePosition();
            if (result) {
              resolve?.(true);
              hide();
              return true;
            } else {
              reject?.(false);
              return false;
            }
          } catch (error) {
            reject?.(error);
            throw error;
          }
        },
        loading: state.isReversing,
        disabled:
          regionBlocked || !!pause ||
          state.isReversing ||
          !state.displayInfo ||
          hasValidationError,
      },
      secondary: {
        label: t("common.cancel"),
        disabled: state.isReversing,
        onClick: async () => {
          reject?.("cancel");
          hide();
          return false;
        },
      },
    };
  }, [state, t, resolve, reject, hide, pause, regionBlocked, regionReason]);

  // Create our own SimpleDialog to handle actions
  // Note: This will be wrapped by registerSimpleDialog's SimpleDialog
  // We need to override the wrapper's SimpleDialog behavior
  return (
    <SimpleDialog
      open={visible}
      onOpenChange={onOpenChange}
      size="md"
      title={t("positions.reverse.title")}
      classNames={{
        content: "oui-border oui-border-line-6",
        // The confirm action reverses the position: shown as a danger pill.
        footer:
          "[&>*:last-child]:oui-bg-danger [&>*:last-child]:oui-text-danger-contrast [&>*:last-child:hover]:oui-bg-danger/80 [&>*:last-child:active]:oui-bg-danger/70",
      }}
      actions={actions}
      closable={!state.isReversing}
    >
      <PauseWarning symbol={position.symbol} position />
      <ReversePosition {...state} />
    </SimpleDialog>
  );
};

export const ReversePositionDialogId = "ReversePositionDialogId";

registerSimpleDialog<ReversePositionWidgetProps>(
  ReversePositionDialogId,
  ReversePositionWidget,
  {
    size: "sm",
    classNames: {
      // 420 wide, the shared width of the position action dialogs.
      content: "oui-max-w-md oui-border oui-border-line-6",
    },
    title: () => i18n.t("positions.reverse.title"),
  },
);
