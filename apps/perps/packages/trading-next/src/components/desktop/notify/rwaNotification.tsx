import { useEffect } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  toast,
  Flex,
  CloseIcon,
  ExclamationFillIcon,
  Text,
  useScreen,
} from "@paxeer-network/ui";

const toastId = "rwaOutsideMarketHoursNotify";

const RwaOutsideMarketHoursNotify = () => {
  const { t } = useTranslation();

  const closeNotify = () => {
    toast.remove(toastId);
  };

  const { isMobile } = useScreen();
  useEffect(() => {
    if (isMobile) {
      setTimeout(() => {
        toast.dismiss(toastId);
      }, 3000);
    }
  }, [isMobile]);

  return (
    <Flex
      r="lg"
      className="oui-bg-base-6 oui-relative oui-max-w-sm oui-overflow-hidden oui-shadow-lg"
    >
      <Flex
        direction="column"
        justify="center"
        itemAlign="center"
        className="oui-bg-warning-darken oui-px-1 oui-self-stretch oui-rounded-s-lg"
      >
        <ExclamationFillIcon
          opacity={1}
          className="oui-text-warning-contrast"
          size={16}
        />
      </Flex>
      <Flex p={4} mr={1}>
        <Text size="sm" intensity={80} weight="semibold">
          {t("trading.rwa.outsideMarketHours.notify")}
        </Text>
      </Flex>

      <button
        className="oui-size-6 oui-end-0 oui-top-0 oui-absolute oui-bg-base-8 oui-rounded-se-lg oui-rounded-es-lg oui-inline-flex oui-justify-center oui-items-center oui-cursor-pointer"
        onClick={closeNotify}
      >
        <CloseIcon opacity={1} className="oui-text-base-contrast" size={16} />
      </button>
    </Flex>
  );
};

const showRwaOutsideMarketHoursNotify = () => {
  toast.custom(<RwaOutsideMarketHoursNotify />, {
    id: toastId,
    duration: 3000,
  });
};

RwaOutsideMarketHoursNotify.displayName = "RwaOutsideMarketHoursNotify";
export { RwaOutsideMarketHoursNotify, showRwaOutsideMarketHoursNotify };
