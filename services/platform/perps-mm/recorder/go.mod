module github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder

go 1.25.8

require (
	github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract v0.0.0
	github.com/ethereum/go-ethereum v1.17.4
)

require (
	github.com/ProjectZKM/Ziren/crates/go-runtime/zkvm_runtime v0.0.0-20251001021608-1fe7b43fc4d6 // indirect
	github.com/decred/dcrd/dcrec/secp256k1/v4 v4.0.1 // indirect
	github.com/holiman/uint256 v1.3.2 // indirect
	golang.org/x/sys v0.41.0 // indirect
)

replace github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract => ../contract
