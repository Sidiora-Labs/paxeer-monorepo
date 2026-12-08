import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Button, Flex } from "@paxeer-network/ui";
import { AdjustMarginState } from "../adjustMargin.script";

export const Footer: FC<AdjustMarginState> = (props) => {
  const { t } = useTranslation();
  return (
    <Flex gap={2} className="oui-w-full oui-pt-6">
      <Button
        variant="contained"
        fullWidth
        size="lg"
        color="secondary"
        className="oui-h-control-lg oui-text-base lg:oui-h-control-md lg:oui-text-sm"
        onClick={props.close}
      >
        {t("common.cancel")}
      </Button>
      <Button
        variant="contained"
        color="primary"
        fullWidth
        size="lg"
        className="oui-h-control-lg oui-text-base lg:oui-h-control-md lg:oui-text-sm"
        loading={props.isLoading}
        disabled={!props.canConfirm}
        onClick={props.onConfirm}
      >
        {t("common.confirm")}
      </Button>
    </Flex>
  );
};

export default Footer;
