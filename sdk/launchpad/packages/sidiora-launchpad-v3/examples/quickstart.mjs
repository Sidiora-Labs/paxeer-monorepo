import { connectIncipio } from '@sidioralabs/incipio';

const api = await connectIncipio();
const { items } = await api.coins(1);
console.log('chain', api.chainId, 'pools', items.length);
if (items.length) {
  const { poolAddress } = items[0];
  const coin = await api.coin(poolAddress);
  console.log('spotPriceUsdlRaw', coin.spotPriceUsdlRaw, coin.quality);
  console.log('trades', (await api.trades(poolAddress, 1)).items.length);
  const end = new Date();
  const bars = await api.candles(poolAddress, '1d', new Date(end.getTime() - 7 * 86400000), end, 1);
  console.log('candles', bars.items.length);
}
