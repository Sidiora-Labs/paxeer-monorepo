import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import { useTranslation } from "@paxeer-network/i18n";
import {
  ArrowLeftRightIcon,
  Button,
  modal,
  useScreen,
} from "@paxeer-network/ui";
import { ReversePositionDialogId } from "../../reversePosition";

export const ReversePositionButton = (props: { position: any }) => {
  const { position } = props;
  const pause = useMarketPause(position.symbol);
  const { isMobile } = useScreen();
  const { t } = useTranslation();

  const { regionBlocked, regionReason } = useRegionBlock("open");
  if (regionBlocked) return <button disabled className="oui-text-xs oui-opacity-60">{regionReason}</button>;
  return (
    <Button
      disabled={!!pause}
      type="button"
      aria-label={t("positions.reverse.title")}
      variant={isMobile ? "outlined" : "text"}
      color="secondary"
      size="sm"
      style={{ transform: "rotate(90deg)" }}
      className={
        isMobile
          ? "oui-size-11 oui-shrink-0 oui-p-0 -oui-my-1.5"
          : "oui-size-4 oui-shrink-0 oui-rounded-none !oui-p-0"
      }
      onClick={() => {
        modal.show(ReversePositionDialogId, {
          position,
        });
      }}
    >
      <ArrowLeftRightIcon
        size={16}
        opacity={1}
        className="oui-text-base-contrast-54 hover:oui-text-base-contrast-80"
      />
    </Button>
  );
};
