import os

from chainflow_data_gateway import ChainflowDataGateway

with ChainflowDataGateway() as client:
    print(client.gateway.list_health().strip())
    if os.getenv("REST_API_KEY"):
        for row in client.markets.list().markets:
            print(row.symbol, row.price if row.price is not None else "price unavailable")
