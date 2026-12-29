import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';

const client = new ChainflowDataGateway();
console.log((await client.gateway.listHealth()).trim());
if (process.env.REST_API_KEY) {
  for (const row of (await client.markets.list()).markets) {
    console.log(row.symbol, row.price ?? 'price unavailable');
  }
}
