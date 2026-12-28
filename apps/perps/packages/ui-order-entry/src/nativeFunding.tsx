import React from "react";
import { formatUnits } from "viem";
import { useTranslation } from "@paxeer-network/i18n";
import type { NativeOrderReview } from "@paxeer-network/paxeer-backend/nativeTrading";
export type Terms = NonNullable<NativeOrderReview["terms"]>;

export function FundingNotice({
  terms,
  confirm = false,
}: {
  terms: Terms;
  confirm?: boolean;
}) {
  const { t } = useTranslation();
  const { funding: f, price, allowance } = terms;
  if (f.source === "insufficient")
    return (
      <p role="alert">
        {t("orderEntry.nativeFunding.short", {
          amount: formatUnits(f.shortfall, 6),
        })}
      </p>
    );
  if (f.source !== "wallet" && f.source !== "split") return null;
  const reserve =
    f.depositAmount < f.reserveAmount ? f.depositAmount : f.reserveAmount;
  return (
    <div
      className="oui-my-2 oui-space-y-1 oui-rounded-lg oui-bg-base-5 oui-p-2 oui-text-xs oui-leading-5 oui-text-base-contrast-80"
      style={{ overflowWrap: "anywhere" }}
    >
      <p>
        {t("orderEntry.nativeFunding.breakdown", {
          amount: formatUnits(f.depositAmount, 6),
          used: formatUnits(f.depositAmount - reserve, 6),
          reserve: formatUnits(reserve, 6),
          count:
            (f.source === "split" ? 2 : 1) +
            Number(allowance < f.depositAmount),
        })}
      </p>
      {f.source === "split" && <p>{t("orderEntry.nativeFunding.split")}</p>}
      <p>{t("orderEntry.nativeFunding.owned")}</p>
      {f.source === "wallet" && (
        <p className="oui-text-warning">
          {t(
            confirm
              ? "orderEntry.nativeFunding.fixed"
              : "orderEntry.nativeFunding.estimate",
            { price: formatUnits(price, 18) },
          )}
        </p>
      )}
    </div>
  );
}
