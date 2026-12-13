'use client';

const pad = (value: number) => String(value).padStart(2, '0');

export function TradeTime({ seconds }: { seconds?: string }) {
  const date = seconds && /^(0|[1-9]\d*)$/.test(seconds) ? new Date(Number(seconds) * 1000) : null;
  const iso = date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  return (
    <td className="text-right text-xs tabular-nums text-text-muted">
      {date && iso ? (
        <time dateTime={iso} title={iso}>
          {pad(date.getHours())}:{pad(date.getMinutes())}:{pad(date.getSeconds())}
          <br />
          {date.getFullYear()}-{pad(date.getMonth() + 1)}-{pad(date.getDate())}
        </time>
      ) : '—'}
    </td>
  );
}
