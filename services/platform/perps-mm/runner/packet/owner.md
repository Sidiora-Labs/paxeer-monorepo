# House liquidity | 2027-01-16 UTC

**Restricted, review before reset**. Worst observed loss $0 against $1000.

No independent drain proof.

Two-sided uptime in ms. Depth is time-weighted weaker-side USD / target at 10, 25, 50, 100 and 200 bp from fair. Unknown time earns zero.

|Market|Scheduled|Eligible|Max gap ms|Depth|Independent USD|p99 removal ms|Fills|Inventory USD|Execution less fees USD|Missing ms|
|---|---|---|---|---|---|---|---|---|---|---|
|BTC|0/86400000|0/86400000|86400000|0/100, 0/200, 0/300, 0/400, 0/500|13897.939814814814814814|unknown|0|0|0|85799609|

## Equity bridge (USD)

Opening 1000000 + realised spread 0 + inventory 0 - fees 0 + funding 0 + mark basis change 0 + transfers 0 + collateral 0 - deficit change 0 + documented rounding 0 + residue 0 = closing 1000000.
Residue bound 0 raw USD. External gas 0.0000000000012, hedge 0, economic net -0.0000000000012.
Minimum observed headroom $1000000. Stress failures [].

## Controls and limits

- 00:00:00.520 BTC pull, reference, 86399480 ms
- 00:00:14.420 BTC pull, warming, 86385580 ms

**Disable** until cleared. Failed gates include incomplete service evidence, active latch, residuals unverified.
