from layerx_sdk import PxClient

chain_id = PxClient("https://api-mainnet-beta.paxeer.network").get_chain_id()
if chain_id != 125:
    raise RuntimeError("Unexpected chain")
print("Paxeer X", chain_id)
