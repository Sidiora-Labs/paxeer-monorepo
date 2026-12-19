import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';

const client = new ChainflowDataGateway();
console.log((await client.gateway.listHealth()).trim());
