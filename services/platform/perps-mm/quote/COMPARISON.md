# Keeper simulator figures only

These synthetic observations cannot predict live performance. Each pair
uses sim.Replay with the same 12 one-second blocks, previous committed
state, one unit of simulated capital and synthetic warm reference outputs.
The first sampled second includes initial observation. There is no
replacement latency beyond the next block. No signer or network is used.

Neutral uses the destination grid, cold fee assumptions, 0.25 s delay,
20 s exit estimate, 0.00001 fractional volatility and zero other simulated
charges. Incumbent requests two $25 clips at 10 and 20 bp from mark.
Both use the same enrollment, safety and scheduling envelope, so the T
slot cap limits the incumbent to one per side and N stays closed.
The hook exercises the keeper with synthetic eligibility and lot masks.
It does not reproduce a live sender or estimate executable exit capacity.

In block six the jump case steps the index up 1 bp and supplies a stress
volatility ratio of 3. The sweep sends a $160 sell IOC. The gap omits
updates from block six onward and trips on aggregate age. Close injects
the session pull even on continuous symbols. Stress inner clips on S and
T fall below the minimum. The ASTER sweep also leaves too little budget
for a replacement bid after the inventory haircut.

Both counts milliseconds with two sides. Each depth column is cumulative
USD at limit inside that many bp of index, averaged across both sides and
all 12 samples, with empty seconds included. Fills count individual maker
matches. End q is signed base. Profit is USD at terminal index. Edge uses
signed fill base times pre-fill index less fill price. Move uses prior
inventory through the next index observation. Fee is the signed maker
charge from Fill. Net adds edge and move and subtracts fee. No hourly
boundary, gas charge, hedge or terminal liquidation is simulated.
Displayed values are rounded after summing.

|Market|Case|Policy|Both ms|10|25|50|100|200|Fills|End q|Edge|Move|Fee|Net|
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|BTC|calm|neutral|11000|91.30|182.87|266.12|349.37|424.04|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|calm|incumbent|11000|22.55|45.10|45.10|45.10|45.10|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|jump|neutral|10000|41.50|93.38|136.93|170.22|195.12|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|jump|incumbent|11000|15.38|45.10|45.10|45.10|45.10|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|sweep|neutral|11000|87.15|161.26|244.51|327.75|402.43|2|0.00266|0.209640|0.000000|0.023909|0.185731|
|BTC|sweep|incumbent|10000|21.53|43.05|43.05|43.05|43.05|2|0.00082|0.073800|0.000000|0.007369|0.066431|
|BTC|gap|neutral|7000|58.10|116.37|166.32|216.27|257.76|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|gap|incumbent|7000|14.35|28.70|28.70|28.70|28.70|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|close|neutral|5000|41.50|83.12|116.42|149.72|174.61|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|BTC|close|incumbent|5000|10.25|20.50|20.50|20.50|20.50|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|calm|neutral|11000|0.00|45.38|90.75|132.00|172.61|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|calm|incumbent|11000|22.00|44.00|44.00|44.00|44.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|jump|neutral|10000|0.00|20.63|46.25|67.75|84.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|jump|incumbent|11000|15.01|44.00|44.00|44.00|44.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|sweep|neutral|11000|0.00|43.31|86.63|127.88|168.50|2|0.66000|0.257400|0.000000|0.014811|0.242589|
|SOL|sweep|incumbent|10000|21.00|42.00|42.00|42.00|42.00|2|0.32000|0.072000|0.000000|0.007189|0.064811|
|SOL|gap|neutral|7000|0.00|28.88|57.75|82.50|106.87|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|gap|incumbent|7000|14.00|28.00|28.00|28.00|28.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|close|neutral|5000|0.00|20.63|41.25|57.75|74.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|SOL|close|incumbent|5000|10.00|20.00|20.00|20.00|20.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|calm|neutral|11000|0.00|27.39|54.77|88.00|129.55|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|calm|incumbent|11000|22.80|45.60|45.60|45.60|45.60|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|jump|neutral|5000|0.00|12.45|24.90|38.19|54.81|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|jump|incumbent|11000|15.52|45.60|45.60|45.60|45.60|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|sweep|neutral|11000|0.00|26.14|52.28|85.50|127.05|2|0.24000|0.180000|0.000000|0.008973|0.171027|
|TSLA|sweep|incumbent|10000|21.76|43.52|43.52|43.52|43.52|2|0.20000|0.075000|0.000000|0.007489|0.067511|
|TSLA|gap|neutral|7000|0.00|17.43|34.85|54.79|79.72|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|gap|incumbent|7000|14.51|29.02|29.02|29.02|29.02|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|close|neutral|5000|0.00|12.45|24.90|38.19|54.81|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|TSLA|close|incumbent|5000|10.36|20.73|20.73|20.73|20.73|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|calm|neutral|11000|0.00|0.00|17.87|17.87|17.87|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|calm|incumbent|11000|22.46|22.46|22.46|22.46|22.46|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|jump|neutral|5000|0.00|0.00|8.12|8.12|8.12|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|jump|incumbent|11000|15.17|22.46|22.46|22.46|22.46|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|sweep|neutral|4000|0.00|0.00|12.06|12.06|12.06|1|20.00000|0.080000|0.000000|0.002988|0.077012|
|ASTER|sweep|incumbent|10000|21.42|21.42|21.42|21.42|21.42|1|25.00000|0.025000|0.000000|0.003746|0.021254|
|ASTER|gap|neutral|7000|0.00|0.00|11.37|11.37|11.37|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|gap|incumbent|7000|14.29|14.29|14.29|14.29|14.29|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|close|neutral|5000|0.00|0.00|8.12|8.12|8.12|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|ASTER|close|incumbent|5000|10.21|10.21|10.21|10.21|10.21|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|calm|neutral|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|calm|incumbent|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|jump|neutral|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|jump|incumbent|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|sweep|neutral|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|sweep|incumbent|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|gap|neutral|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|gap|incumbent|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|close|neutral|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
|PAX|close|incumbent|0|0.00|0.00|0.00|0.00|0.00|0|0.00000|0.000000|0.000000|0.000000|0.000000|
