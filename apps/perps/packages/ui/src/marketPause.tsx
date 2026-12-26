import type { ReactNode } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";

function utcTime(since: number) {
  const iso = new Date(since).toISOString();
  const today = new Date().toISOString().slice(0, 10);
  return (
    iso.slice(iso.startsWith(today) ? 11 : 0, 19).replace("T", " ") + " UTC"
  );
}

export function MarketPrice({
  symbol,
  children,
  compact = false,
  noticeClassName,
}: {
  symbol: string;
  children?: ReactNode;
  compact?: boolean;
  noticeClassName?: string;
}) {
  const pause = useMarketPause(symbol);
  const { t } = useTranslation();
  if (!pause) return <>{children}</>;
  const reason =
    pause.since === null
      ? t("markets.pause.reason")
      : t("markets.pause.since", { time: utcTime(pause.since) });
  const resume = t("markets.pause.resume");
  if (compact)
    return (
      <span className="oui-text-warning" title={reason + " " + resume}>
        {t("markets.pause.short")}
      </span>
    );
  return (
    <span
      role="status"
      className={`oui-block oui-whitespace-normal oui-text-xs oui-font-normal oui-leading-4 oui-text-warning${noticeClassName ? " " + noticeClassName : ""}`}
    >
      <strong>{reason}</strong> {resume}
    </span>
  );
}

export function PauseWarning({
  symbol,
  position = false,
}: {
  symbol: string;
  position?: boolean;
}) {
  const pause = useMarketPause(symbol);
  const { t } = useTranslation();
  if (!pause) return null;
  return (
    <span className="oui-block oui-whitespace-normal oui-text-xs oui-leading-4 oui-text-warning">
      {t("markets.pause.reason")}. {t("markets.pause.limit")}
      {position && (
        <>
          {" "}
          {t("markets.pause.risk")} {t("markets.pause.values")}
        </>
      )}
    </span>
  );
}

/** Keep the full explanation readable across the row, outside numeric cells. */
export function PauseRow({
  symbol,
  columns,
  position = false,
}: {
  symbol: string;
  columns: number;
  position?: boolean;
}) {
  const pause = useMarketPause(symbol);
  if (!pause) return null;
  return (
    <tr>
      <td colSpan={columns} className="oui-px-4 oui-pb-2">
        <div className="oui-max-w-xl">
          {position ? (
            <PauseWarning symbol={symbol} position />
          ) : (
            <MarketPrice symbol={symbol} />
          )}
        </div>
      </td>
    </tr>
  );
}
