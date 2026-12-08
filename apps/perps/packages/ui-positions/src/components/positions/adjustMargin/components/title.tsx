import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Flex,
  Text,
  Divider,
  CloseIcon,
  IconButton,
} from "@paxeer-network/ui";

export const Title: FC<{ close: () => void }> = ({ close }) => {
  const { t } = useTranslation();
  return (
    <div className="oui-w-full [&_button]:oui-size-8 [&_button]:oui-shrink-0 [&_button]:oui-bg-base-6 [&_button:hover]:oui-bg-base-5 [&_button:hover]:oui-text-base-contrast">
      <Flex justify="between" itemAlign="center">
        <Text className="oui-text-lg oui-font-semibold" intensity={98}>
          {t("positions.adjustMargin.title")}
        </Text>
        <IconButton onClick={close} color="secondary">
          <CloseIcon size={16} color="inherit" opacity={1} />
        </IconButton>
      </Flex>
      <Divider className="oui-mt-4 oui-w-full" />
    </div>
  );
};

export default Title;
