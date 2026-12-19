module example.com/chainflow-example

go 1.25

require (
	chainflow-data-gateway v0.0.0
	github.com/gorilla/websocket v1.5.3
)

require (
	github.com/tidwall/gjson v1.18.0 // indirect
	github.com/tidwall/match v1.1.1 // indirect
	github.com/tidwall/pretty v1.2.1 // indirect
	github.com/tidwall/sjson v1.2.5 // indirect
)

replace chainflow-data-gateway => ../..
