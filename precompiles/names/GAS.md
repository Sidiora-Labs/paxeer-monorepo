# Names gas

Dynamic execution only, excluding transaction intrinsic gas. Fresh slots
cost 20,000 gas in these tests. A higher chain setting increases that cost.
Every row runs through the EVM in TestGasGolden. Each charge is also tried
one gas short, checking the pre-call state root and log count on failure.

| Call | Gas | Charges |
| --- | ---: | ---: |
| commit | 54,976 | 17 |
| register free | 298,181 | 107 |
| register paid and refund one wei | 318,317 | 111 |
| renew paid | 45,623 | 32 |
| setText | 77,350 | 37 |
| setContenthash | 49,989 | 29 |
| transferFrom | 108,688 | 50 |
| multicall of 16 distinct text writes | 1,237,705 | 577 |

Registration and renewal use one year, no reverse or initial records,
and a four-letter paid or seven-letter free label. The transfer starts
with a single token, empty records and a zero resolver.
TestGasInputLimit uses 65,536 bytes with 16 distinct 128-byte keys and
2,048-byte values. It costs 23,833,408 gas under the test configuration.
