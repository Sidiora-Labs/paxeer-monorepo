import { useAppContext } from "@paxeer-network/react-app";
import { useScreen } from "@paxeer-network/ui";
import { TabTypes, useReferralContext } from "../../../provider";

export type AsAnAffiliateReturns = ReturnType<typeof useAsAnAffiliateScript>;

export const useAsAnAffiliateScript = () => {
  const {
    isAffiliate,
    isLoading,
    referralInfo,
    becomeAnAffiliateUrl,
    onBecomeAnAffiliate,
    setShowHome,
    setTab,
  } = useReferralContext();

  const { wrongNetwork } = useAppContext();

  const becomeAnAffiliate =
    onBecomeAnAffiliate ??
    (becomeAnAffiliateUrl?.trim()
      ? () => window.open(becomeAnAffiliateUrl, "_blank", "noopener,noreferrer")
      : undefined);

  const onEnterAffiliatePage = () => {
    setTab(TabTypes.affiliate);
    setShowHome(false);
  };

  const { isMobile } = useScreen();

  return {
    isAffiliate,
    isLoading,
    referralInfo,
    onEnterAffiliatePage,
    becomeAnAffiliate,
    wrongNetwork,
    isMobile,
  };
};
