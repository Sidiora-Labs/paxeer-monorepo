// Only infer a label for known selectors. Keep decoded names and unknown selectors intact.
const names = new Map([
  [ '0x68cafd12', 'settle' ],
  [ '0x1622dbe4', 'buy' ],
  [ '0x92cdbac5', 'sell' ],
  [ '0xac68a748', 'claimFees' ],
  [ '0xa9059cbb', 'transfer' ],
  [ '0x23b872dd', 'transferFrom' ],
  [ '0x095ea7b3', 'approve' ],
]);

export default function transferMethod(method: string) {
  return names.get(method.toLowerCase()) ?? method;
}
