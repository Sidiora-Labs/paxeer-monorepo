module example.com/chainflow-example

go 1.25

require (
	github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go v0.1.0
	github.com/gorilla/websocket v1.5.3
)

require (
	github.com/tidwall/gjson v1.18.0 // indirect
	github.com/tidwall/match v1.1.1 // indirect
	github.com/tidwall/pretty v1.2.1 // indirect
	github.com/tidwall/sjson v1.2.5 // indirect
)

replace github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go => ../..
