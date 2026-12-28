import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import { useTranslation } from "@paxeer-network/i18n";
import {
  ArrowLeftRightIcon,
  Button,
  Tooltip,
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
  const title = t("positions.reverse.title");
  const label = regionBlocked ? `${title}: ${regionReason}` : title;
  const button = (
    <Button
      disabled={regionBlocked || !!pause}
      type="button"
      aria-label={label}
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
  return regionBlocked ? <Tooltip content={label}>{button}</Tooltip> : button;
};
