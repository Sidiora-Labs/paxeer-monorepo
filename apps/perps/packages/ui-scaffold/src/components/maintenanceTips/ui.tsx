import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Divider,
  Flex,
} from "@paxeer-network/ui";
import { CloseIcon, InfoIcon } from "../icons";
import { MaintenanceTipInterface } from "./script";

export const MaintenanceTipsUI = (props: MaintenanceTipInterface) => {
  const { showTips, showDialog, tipsContent, closeTips, dialogContent } = props;
  const { t } = useTranslation();

  if (showDialog) {
    return (
      <Dialog open={true}>
        <DialogContent
          closable={false}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="oui-w-80 md:oui-w-auto"
        >
          <DialogHeader>
            <DialogTitle>{t("maintenance.dialog.title")}</DialogTitle>
          </DialogHeader>
          <Divider />
          <DialogBody className="oui-text-xs md:oui-text-sm">
            {dialogContent}
          </DialogBody>
        </DialogContent>
      </Dialog>
    );
  }
  if (!showTips) {
    return <></>;
  }
  return (
    <Flex
      className={cn(
        "oui-relative oui-gap-2 oui-text-xs oui-text-warning-darken md:oui-text-sm",
        "oui-border oui-border-warning-darken/20 oui-bg-warning-darken/10",
        "oui-mx-2 oui-py-3 oui-pe-11 oui-ps-3 md:oui-mx-0 md:oui-w-full md:oui-ps-4 md:oui-pe-12",
        "oui-rounded",
        "oui-min-h-control-lg",
        "oui-items-start oui-justify-start",
        "xl:oui-items-center xl:oui-justify-center xl:oui-px-12",
      )}
    >
      <div className="oui-flex oui-items-start oui-justify-start oui-gap-2">
        <InfoIcon size={20} className="oui-size-4 oui-shrink-0 md:oui-mt-0.5" />
        <Box className="oui-font-semibold">{tipsContent}</Box>
      </div>
      <CloseIcon
        size={16}
        className="oui-absolute oui-end-2 oui-top-2/4 oui-box-content oui-size-4 -oui-translate-y-2/4 oui-cursor-pointer oui-rounded-full oui-p-1 oui-text-base-contrast-54 oui-transition-colors hover:oui-bg-line-12 hover:oui-text-base-contrast md:oui-end-3"
        onClick={closeTips}
      />
    </Flex>
  );
};
