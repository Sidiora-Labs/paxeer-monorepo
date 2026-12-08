import { FC } from "react";
import { Flex, SimpleDialog, Text } from "@paxeer-network/ui";
import { APIKeyItem } from "@paxeer-network/hooks";
import { formatKey } from "../apiManager.ui";
import { useTranslation, Trans } from "@paxeer-network/i18n";

export const DeleteAPIKeyDialog: FC<{
  item: APIKeyItem;
  open: boolean;
  setOpen?: any;
  onDelete?: (item: APIKeyItem) => Promise<void>;
}> = (props) => {
  const { item, open, setOpen, onDelete } = props;
  const { t } = useTranslation();
  return (
    <SimpleDialog
      size="md"
      open={open}
      onOpenChange={setOpen}
      title={t("portfolio.apiKey.delete.dialog.title")}
      actions={{
        primary: {
          label: t("common.confirm"),
          "data-testid": "oui-testid-apiKey-deleteApiKey-dialog-confirm-btn",
          className: "oui-min-w-24",
          size: "md",
          onClick: async () => {
            await props.onDelete?.(item);
            setOpen(false);
          },
        },
        secondary: {
          label: t("common.cancel"),
          className: "oui-min-w-24",
          size: "md",
          onClick: async () => {
            setOpen(false);
          },
        },
      }}
      classNames={{
        footer: "oui-justify-end",
        content:
          "oui-bg-base-8 max-lg:oui-top-auto max-lg:oui-bottom-0 max-lg:oui-max-w-none max-lg:oui-translate-y-0 max-lg:oui-rounded-b-none max-lg:oui-rounded-t-xl",
      }}
    >
      <Flex className="oui-text-sm oui-text-base-contrast-80">
        {/* @ts-ignore */}
        <Trans
          i18nKey="portfolio.apiKey.delete.dialog.description"
          values={{ apiKey: formatKey(item?.paxeerNetwork_key) }}
          components={[<Text color="primary" className="oui-px-1" />]}
        />
      </Flex>
    </SimpleDialog>
  );
};
