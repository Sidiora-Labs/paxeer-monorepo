from chainflow_data_gateway import ChainflowDataGateway

with ChainflowDataGateway() as client:
    print(client.gateway.list_health().strip())
