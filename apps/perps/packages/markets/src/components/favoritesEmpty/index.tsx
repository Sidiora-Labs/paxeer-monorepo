import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Button,
  cn,
  EmptyStateIcon,
  Flex,
  PlusIcon,
  Text,
} from "@paxeer-network/ui";

type FavoritesEmptyProps = {
  className?: string;
  onClick: () => void;
};

export const FavoritesEmpty: FC<FavoritesEmptyProps> = (props) => {
  const { t } = useTranslation();
  return (
    <Flex
      direction="column"
      itemAlign="center"
      gapY={4}
      className={cn(
        "oui-py-12 oui-text-center oui-text-base-contrast-36 [&>svg:first-child]:oui-size-12",
        props.className,
      )}
    >
      <EmptyStateIcon />
      <Button
        color="gray"
        size="sm"
        className="oui-bg-base-5 oui-text-sm oui-font-semibold hover:oui-bg-base-4"
        onClick={props.onClick}
      >
        <PlusIcon
          className="oui-me-1 oui-text-base-contrast"
          opacity={1}
          size={12}
        />
        <Text intensity={98}>{t("markets.favorites.addFavorites")}</Text>
      </Button>
    </Flex>
  );
};
