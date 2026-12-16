package pricefeed

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"

	pfabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed/abi"
)

func argumentTypes(arguments abi.Arguments) string {
	types := make([]string, len(arguments))
	for i, argument := range arguments {
		types[i] = argument.Type.String()
	}
	return "(" + strings.Join(types, ",") + ")"
}

func TestPriceFeedABIGolden(t *testing.T) {
	file, err := os.ReadFile("abi/abi.json")
	require.NoError(t, err)
	require.Equal(t, string(file), pfabi.JSON)

	parsed, err := abi.JSON(strings.NewReader(pfabi.JSON))
	require.NoError(t, err)

	const (
		price       = "(uint256,uint256,uint64,int64,uint32,bool)"
		market      = "(uint64,string,string,uint256,uint256,bool)"
		observation = "(uint64,uint256,uint256,uint64,int64)"
		params      = "(uint64,uint64,uint32,uint32,uint32,uint32,uint32,uint64,uint32,uint64)"
	)
	methods := []struct {
		name, sig, selector, mutability, outputs string
	}{
		{"registerFeedKey", "registerFeedKey(bytes)", "5d6617d9", "nonpayable", "(address)"},
		{"revokeFeedKey", "revokeFeedKey()", "50efc392", "nonpayable", "()"},
		{"getPrice", "getPrice(uint256)", "e7572230", "view", "(" + price + ")"},
		{"getPriceBySymbol", "getPriceBySymbol(string)", "f86f3593", "view", "(" + price + ")"},
		{"getPrices", "getPrices(uint256[])", "09cb3a4e", "view", "(" + price + "[])"},
		{"getMarket", "getMarket(uint256)", "eb44fdd3", "view", "(" + market + ")"},
		{"getMarketCount", "getMarketCount()", "fd69f3c2", "view", "(uint256)"},
		{"marketIdOf", "marketIdOf(string)", "19fa583c", "view", "(uint256)"},
		{"getObservation", "getObservation(uint256,address)", "48f83666", "view", "(" + observation + ")"},
		{"getFeedKey", "getFeedKey(address)", "2d6f477c", "view", "(bytes,address)"},
		{"getValidatorByFeedAccount", "getValidatorByFeedAccount(address)", "007eb855", "view", "(address)"},
		{"getParams", "getParams()", "5e615a6b", "view", "(" + params + ")"},
	}
	require.Len(t, parsed.Methods, len(methods))
	for _, want := range methods {
		t.Run(want.name, func(t *testing.T) {
			got, ok := parsed.Methods[want.name]
			require.True(t, ok)
			require.Equal(t, want.sig, got.Sig)
			require.Equal(t, common.FromHex(want.selector), got.ID)
			require.Equal(t, want.mutability, got.StateMutability)
			require.Equal(t, want.outputs, argumentTypes(got.Outputs))
			resolved, err := parsed.MethodById(got.ID)
			require.NoError(t, err)
			require.Equal(t, want.name, resolved.Name)
		})
	}
	require.Equal(t, []string{"pubKey", "feedAccount"},
		[]string{parsed.Methods["getFeedKey"].Outputs[0].Name, parsed.Methods["getFeedKey"].Outputs[1].Name})
	require.Equal(t, []string{"indexPrice", "markPrice", "timestampMs", "height", "sources", "fresh"},
		parsed.Methods["getPrice"].Outputs[0].Type.TupleRawNames)
	require.Equal(t, []string{"marketId", "symbol", "chainflowSymbol", "minPrice", "maxPrice", "enabled"},
		parsed.Methods["getMarket"].Outputs[0].Type.TupleRawNames)
	require.Equal(t, []string{"sequence", "indexPrice", "markPrice", "sourceTimestampMs", "height"},
		parsed.Methods["getObservation"].Outputs[0].Type.TupleRawNames)
	require.Equal(t, []string{"stalenessWindowMs", "maxClockSkewMs", "minSources", "maxDivergenceBps", "maxDeviationBps",
		"maxObservationsPerSubmission", "maxSubmissionBytes", "markEmaTauMs", "maxMarkBasisBps", "maxPriceAgeMs"},
		parsed.Methods["getParams"].Outputs[0].Type.TupleRawNames)

	events := []struct {
		name, sig, topic string
		indexed          []bool
		inputs           []string
	}{
		{"FeedKeyRegistered", "FeedKeyRegistered(address,address,bytes,address)",
			"397ad0e3fa026f61c210e8e110f9afe6523d620f132e3155d33748bfcea99176",
			[]bool{true, true, false, false}, []string{"validator", "feedAccount", "pubKey", "previousFeedAccount"}},
		{"FeedKeyRevoked", "FeedKeyRevoked(address,address)",
			"5aaf7fdb739922e45542b2ff7dfa2a5a2e1a9537a6f30b7bbf2b280b0dfb54a1",
			[]bool{true, true}, []string{"validator", "feedAccount"}},
	}
	require.Len(t, parsed.Events, len(events))
	for _, want := range events {
		t.Run(want.name, func(t *testing.T) {
			got, ok := parsed.Events[want.name]
			require.True(t, ok)
			require.Equal(t, want.sig, got.Sig)
			require.Equal(t, common.HexToHash(want.topic), got.ID)
			require.False(t, got.Anonymous)
			indexed := make([]bool, len(got.Inputs))
			names := make([]string, len(got.Inputs))
			for i, input := range got.Inputs {
				indexed[i] = input.Indexed
				names[i] = input.Name
			}
			require.Equal(t, want.indexed, indexed)
			require.Equal(t, want.inputs, names)
			resolved, err := parsed.EventByID(got.ID)
			require.NoError(t, err)
			require.Equal(t, want.name, resolved.Name)
		})
	}

	t.Run("acceptance_5_4_7", func(t *testing.T) {
		for name, method := range parsed.Methods {
			require.NotContains(t, strings.ToLower(name), "submit", name)
			require.False(t, method.IsPayable(), name)
			if name != "registerFeedKey" && name != "revokeFeedKey" {
				require.Equal(t, "view", method.StateMutability, name)
			}
		}
	})

	t.Run("acceptance_5_8_6", func(t *testing.T) {
		source, err := os.ReadFile("PriceFeed.sol")
		require.NoError(t, err)
		code := regexp.MustCompile(`(?s)/\*.*?\*/|//[^\n]*`).ReplaceAllString(string(source), "")
		require.Contains(t, code,
			"address constant PRICEFEED_PRECOMPILE_ADDRESS = 0x0000000000000000000000000000000000001020;")
		require.Contains(t, code, "IPriceFeed constant PRICEFEED_CONTRACT = IPriceFeed(PRICEFEED_PRECOMPILE_ADDRESS);")
		var functions []string
		for _, match := range regexp.MustCompile(`\bfunction\s+(\w+)\s*\(`).FindAllStringSubmatch(code, -1) {
			if match[1] == "getRound" || match[1] == "getRounds" {
				continue // V2 declarations are checked against their own ABI below.
			}
			functions = append(functions, match[1])
		}
		wantFunctions := make([]string, len(methods))
		for i, method := range methods {
			wantFunctions[i] = method.name
		}
		require.Equal(t, wantFunctions, functions)
		var declared []string
		for _, match := range regexp.MustCompile(`\bevent\s+(\w+)\s*\(`).FindAllStringSubmatch(code, -1) {
			if match[1] == "PriceAggregated" {
				continue
			}
			declared = append(declared, match[1])
		}
		require.Equal(t, []string{"FeedKeyRegistered", "FeedKeyRevoked"}, declared)
		var structs []string
		for _, match := range regexp.MustCompile(`\bstruct\s+(\w+)\s*\{`).FindAllStringSubmatch(code, -1) {
			if match[1] == "Round" {
				continue
			}
			structs = append(structs, match[1])
		}
		require.Equal(t, []string{"Price", "Market", "Observation", "Params"}, structs)
	})
}

func TestPriceFeedV2ABISource(t *testing.T) {
	file, err := os.ReadFile("abi/abi_v2.json")
	require.NoError(t, err)
	require.Equal(t, string(file), pfabi.JSONV2)
	parsed, err := abi.JSON(strings.NewReader(pfabi.JSONV2))
	require.NoError(t, err)
	legacy, err := abi.JSON(strings.NewReader(pfabi.JSON))
	require.NoError(t, err)
	for name, method := range legacy.Methods {
		require.Equal(t, method, parsed.Methods[name], name)
	}
	for name, event := range legacy.Events {
		require.Equal(t, event, parsed.Events[name], name)
	}
	require.Len(t, parsed.Methods, len(legacy.Methods)+2)
	require.Len(t, parsed.Events, len(legacy.Events)+1)

	t.Run("PriceAggregated", func(t *testing.T) {
		const signature = "PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"
		event, ok := parsed.Events["PriceAggregated"]
		require.True(t, ok)
		require.Equal(t, signature, event.Sig)
		require.Equal(t, crypto.Keccak256Hash([]byte(signature)), event.ID)
		require.False(t, event.Anonymous)
		indexed := make([]bool, len(event.Inputs))
		names := make([]string, len(event.Inputs))
		for i, input := range event.Inputs {
			indexed[i] = input.Indexed
			names[i] = input.Name
		}
		require.Equal(t, []bool{true, false, false, false, false, false, false}, indexed)
		require.Equal(t, []string{"marketId", "indexPrice", "markPrice", "timestampMs", "sources", "dispersionBps", "roundSeq"}, names)
		resolved, err := parsed.EventByID(event.ID)
		require.NoError(t, err)
		require.Equal(t, event, *resolved)
	})

	source, err := os.ReadFile("PriceFeed.sol")
	require.NoError(t, err)
	code := regexp.MustCompile(`(?s)/\*.*?\*/|//[^\n]*`).ReplaceAllString(string(source), "")
	var functions []string
	for _, match := range regexp.MustCompile(`\bfunction\s+(\w+)\s*\(`).FindAllStringSubmatch(code, -1) {
		functions = append(functions, match[1])
	}
	wantFunctions := make([]string, 0, len(parsed.Methods))
	for name := range parsed.Methods {
		wantFunctions = append(wantFunctions, name)
	}
	require.ElementsMatch(t, wantFunctions, functions)

	round := regexp.MustCompile(`\bstruct\s+Round\s*\{([^}]*)\}`).FindAllStringSubmatch(code, -1)
	require.Len(t, round, 1)
	var fields []string
	for _, field := range strings.Split(round[0][1], ";") {
		if field = strings.Join(strings.Fields(field), " "); field != "" {
			fields = append(fields, field)
		}
	}
	for _, want := range []struct {
		name, input, output, declaration string
	}{
		{"getRound", "(uint256)", "((uint256,uint256,uint64,uint64,int64,uint32,uint32,uint32,uint64,bool))",
			"function getRound(uint256 marketId) external view returns (Round memory);"},
		{"getRounds", "(uint256[])", "((uint256,uint256,uint64,uint64,int64,uint32,uint32,uint32,uint64,bool)[])",
			"function getRounds(uint256[] calldata marketIds) external view returns (Round[] memory);"},
	} {
		t.Run(want.name, func(t *testing.T) {
			method, ok := parsed.Methods[want.name]
			require.True(t, ok)
			require.Equal(t, want.name+want.input, method.Sig)
			require.Equal(t, "view", method.StateMutability)
			require.Equal(t, want.output, argumentTypes(method.Outputs))
			require.Contains(t, strings.Join(strings.Fields(code), " "), want.declaration)
			tuple := method.Outputs[0].Type
			if want.name == "getRounds" {
				tuple = *tuple.Elem
			}
			require.Equal(t, []string{"indexPrice", "markPrice", "timestampMs", "newestSourceMs", "height",
				"sources", "reportingPowerBps", "dispersionBps", "roundSeq", "fresh"}, tuple.TupleRawNames)
			wantFields := make([]string, len(tuple.TupleElems))
			for i, field := range tuple.TupleElems {
				wantFields[i] = field.String() + " " + tuple.TupleRawNames[i]
			}
			require.Equal(t, wantFields, fields)
		})
	}

	// Every source event, including PriceAggregated, must match the V2 ABI.
	events := regexp.MustCompile(`\bevent\s+(\w+)\s*\(([^)]*)\)\s*(anonymous\s*)?;`).FindAllStringSubmatch(code, -1)
	var declared []string
	for _, match := range events {
		declared = append(declared, match[1])
		event, ok := parsed.Events[match[1]]
		require.True(t, ok, match[1])
		require.Equal(t, match[3] != "", event.Anonymous, match[1])
		var inputs []string
		for _, input := range event.Inputs {
			field := input.Type.String() + " "
			if input.Indexed {
				field += "indexed "
			}
			inputs = append(inputs, field+input.Name)
		}
		var sourceInputs []string
		for _, input := range strings.Split(match[2], ",") {
			if input = strings.Join(strings.Fields(input), " "); input != "" {
				sourceInputs = append(sourceInputs, input)
			}
		}
		require.Equal(t, inputs, sourceInputs, match[1])
	}
	wantEvents := make([]string, 0, len(parsed.Events))
	for name := range parsed.Events {
		wantEvents = append(wantEvents, name)
	}
	require.ElementsMatch(t, wantEvents, declared)
}
