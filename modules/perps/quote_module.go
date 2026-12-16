package perps

// QuoteModule is the migration target for the lease plan only. Earlier plan
// handlers run the original manager, including during replay from genesis.
type QuoteModule struct{ AppModule }

func (QuoteModule) ConsensusVersion() uint64 { return 2 }
