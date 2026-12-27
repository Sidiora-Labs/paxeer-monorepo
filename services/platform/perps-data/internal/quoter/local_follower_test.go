package quoter

import "testing"

func TestLocalChainQuotesThroughAFollowerNode(t *testing.T) {
	endpoint, key := localNodeInputs(t, "LOCAL_NODE_FOLLOWER_RPC")
	runLocalChainQuotes(t, endpoint, key)
}
