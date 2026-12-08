import { FC, memo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { SimpleDialog } from "@paxeer-network/ui";

type MaxQtyConfirmProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  maxQty: string;
  onConfirm: () => void;
  base: string;
};

export const MaxQtyConfirm: FC<MaxQtyConfirmProps> = memo((props) => {
  const { t } = useTranslation();
  return (
    <SimpleDialog
      open={props.open}
      title={t("orderEntry.orderConfirm")}
      closable
      onOpenChange={props.onOpenChange}
      size="md"
      classNames={{
        // 420 dialog on desktop; a bottom sheet below the desktop breakpoint.
        content:
          "max-lg:oui-max-w-none max-lg:oui-top-auto max-lg:oui-bottom-0 max-lg:oui-translate-y-0 max-lg:oui-rounded-b-none max-lg:oui-rounded-t-xl",
        footer: "oui-maxQtyConfirm-footer",
        body: "oui-maxQtyConfirm-body",
      }}
      actions={{
        primary: {
          label: t("orderEntry.placeOrderNow"),
          className:
            "oui-primary-btn oui-text-base oui-font-semibold oui-w-full oui-h-control-lg",
          onClick: () => {
            props.onConfirm();
            return Promise.resolve();
          },
        },
        secondary: {
          label: t("common.cancel"),
          className:
            "oui-secondary-btn oui-text-base oui-font-semibold oui-w-full oui-h-control-lg",
          onClick: () => {
            props.onOpenChange(false);
            return Promise.resolve();
          },
        },
      }}
    >
      <div className="oui-maxQtyConfirm-content oui-text-xs lg:oui-text-sm">
        {t("orderEntry.maxQty.reminder.content", {
          maxQty: `${props.maxQty} ${props.base}`,
        })}
      </div>
    </SimpleDialog>
  );
});
