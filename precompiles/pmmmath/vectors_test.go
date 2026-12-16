// SPDX-License-Identifier: BUSL-1.1
package pmmmath

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

type vectorCase struct {
	ID  string                 `json:"id"`
	In  map[string]interface{} `json:"in"`
	Out map[string]interface{} `json:"out"`
}

func readVectors(t *testing.T, name string) []vectorCase {
	t.Helper()
	dir := os.Getenv("POOLS_VECTOR_DIR")
	if dir == "" {
		dir = "testdata"
	}
	return readVectorsFrom(t, name, dir)
}

func readVectorsFrom(t *testing.T, name, dir string) []vectorCase {
	t.Helper()
	path := filepath.Join(dir, name+".json")
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		t.Skipf("vector file absent: %s", path)
	}
	if err != nil {
		t.Fatal(err)
	}
	var corpus struct {
		Schema string       `json:"schema"`
		Kind   string       `json:"kind"`
		Count  string       `json:"count"`
		Cases  []vectorCase `json:"cases"`
	}
	if err := json.Unmarshal(data, &corpus); err != nil {
		t.Fatal(err)
	}
	count, err := strconv.Atoi(corpus.Count)
	if err != nil || corpus.Schema != "evoswap-pools-vectors/1" || corpus.Kind != name || count <= 0 || len(corpus.Cases) != count {
		t.Fatal("unexpected vector corpus")
	}
	seen := map[string]bool{}
	for _, c := range corpus.Cases {
		if seen[c.ID] {
			t.Fatalf("duplicate case %s", c.ID)
		}
		seen[c.ID] = true
	}
	return corpus.Cases
}

// decodeVector preserves arbitrary precision and maps object fields by name.
func decodeVector(t *testing.T, dst interface{}, src interface{}) {
	t.Helper()
	var fill func(reflect.Value, interface{})
	fill = func(v reflect.Value, x interface{}) {
		if v.Type() == reflect.TypeOf((*big.Int)(nil)) {
			text, ok := x.(string)
			if !ok {
				t.Fatalf("integer is not a string: %v", x)
			}
			num, ok := new(big.Int).SetString(text, 10)
			if !ok {
				t.Fatalf("bad integer %q", text)
			}
			v.Set(reflect.ValueOf(num))
			return
		}
		if v.Type() == reflect.TypeOf(common.Address{}) {
			v.Set(reflect.ValueOf(common.HexToAddress(x.(string))))
			return
		}
		if v.Kind() == reflect.Bool {
			v.SetBool(x.(bool))
			return
		}
		fields, ok := x.(map[string]interface{})
		if !ok {
			t.Fatalf("not an object: %v", x)
		}
		for i := 0; i < v.NumField(); i++ {
			key := v.Type().Field(i).Tag.Get("json")
			value, ok := fields[key]
			if !ok {
				t.Fatalf("missing field %s", key)
			}
			fill(v.Field(i), value)
		}
	}
	fill(reflect.ValueOf(dst).Elem(), src)
}

// Encode the Solidity wire layout independently of the precompile's ABI and Go
// structs. JSON object order is not Solidity declaration order.
func canonicalWords(t *testing.T, object map[string]interface{}, fields string) []byte {
	t.Helper()
	var words []byte
	for _, field := range strings.Fields(fields) {
		x := new(big.Int)
		switch value := object[field].(type) {
		case string:
			base := 10
			if strings.HasPrefix(value, "0x") {
				base, value = 16, value[2:]
			}
			if _, ok := x.SetString(value, base); !ok {
				t.Fatalf("invalid %s: %q", field, value)
			}
		case bool:
			if value {
				x.SetInt64(1)
			}
		default:
			t.Fatalf("missing or invalid ABI field %s", field)
		}
		if x.Sign() < 0 {
			x.Add(x, new(big.Int).Lsh(big.NewInt(1), 256))
		}
		if x.Sign() < 0 || x.BitLen() > 256 {
			t.Fatalf("ABI field %s does not fit a word", field)
		}
		words = append(words, common.LeftPadBytes(x.Bytes(), 32)...)
	}
	return words
}

func canonicalCall(signature string, arguments []byte) []byte {
	return append(crypto.Keccak256([]byte(signature))[:4], arguments...)
}

func canonicalBytes(payload []byte) []byte {
	encoded := common.LeftPadBytes([]byte{32}, 32)
	encoded = append(encoded, common.LeftPadBytes(big.NewInt(int64(len(payload))).Bytes(), 32)...)
	encoded = append(encoded, payload...)
	return append(encoded, make([]byte, (32-len(payload)%32)%32)...)
}

const stateFields = `reserveBase reserveQuote refBase refQuote totalShares anchorWad
lastPriceWad pendingPriceWad emaPriceWad lastBaseTimestampMs lastQuoteTimestampMs
lastReanchorMs emaUpdatedMs sigma2Wad kEffWad toxicQStartWad toxicWindowStartMs
blockNumberUsed blockValueUsed windowId windowValueUsed mode confirmCount okCount`

const roundFields = `indexPrice markPrice timestampMs newestSourceMs sources
reportingPowerBps dispersionBps roundSeq fresh ok`

func canonicalSwapInput(t *testing.T, in map[string]interface{}) []byte {
	t.Helper()
	config := in["config"].(map[string]interface{})
	params := config["params"].(map[string]interface{})
	words := canonicalWords(t, config, "baseIsCurrency0 baseMarket quoteMarket baseDecimals quoteDecimals curve")
	for _, group := range []struct{ name, fields string }{
		{"curve", "kWad a0Ms tauMemMs toxicWindowMs toxicThetaWad gammaWad targetBaseShareWad qSoftWad qMaxWad"},
		{"fee", "betaPips feeFloorPips feeMaxPips feeFallbackFloorPips feeFallbackMaxPips zWad leadMs sigmaFloorWad sigmaCapWad alphaWad cStaticPips"},
		{"guard", "dMarkWad dEmaWad tauEmaMs bandWad bandFallbackWad aFreshMs aStaleMs jMaxWad nConf nOk minSources cDispersionMaxPips priceMinWad priceMaxWad"},
		{"cap", "capTradeWad capBlockWad capWindowWad capWindowSeconds"},
	} {
		words = append(words, canonicalWords(t, params[group.name].(map[string]interface{}), group.fields)...)
	}
	words = append(words, canonicalWords(t, in["state"].(map[string]interface{}), stateFields)...)
	words = append(words, canonicalWords(t, in["baseRound"].(map[string]interface{}), roundFields)...)
	words = append(words, canonicalWords(t, in["quoteRound"].(map[string]interface{}), roundFields)...)
	return append(words, canonicalWords(t, in, "baseIn exactIn amount priceLimitWad protocolShareBps nowMs blockNumber blockTimestamp")...)
}

func canonicalSwapResult(t *testing.T, out map[string]interface{}) []byte {
	t.Helper()
	words := canonicalWords(t, out, "amountIn amountOut feeAmount protocolFee feePips oraclePriceWad anchorWad marginalAfterWad modeBefore modeAfter reason")
	return append(words, canonicalWords(t, out["state"].(map[string]interface{}), stateFields)...)
}

func TestPrimitiveVectors(t *testing.T) {
	p := newTestPrecompile(t)
	for _, spec := range []struct {
		file, signature, result, args string
	}{
		{"pmm-integrate", "integrate(uint256,uint256,uint256,uint256,uint256)", "amount", "v0 v1 v2 piWad kWad"},
		{"pmm-solve-trade", "solveTrade(uint256,uint256,uint256,uint256,uint256)", "v2", "v0 v1 delta piWad kWad"},
		{"pmm-solve-target", "solveTarget(uint256,uint256,uint256,uint256)", "v0", "v surplus piWad kWad"},
	} {
		t.Run(spec.file, func(t *testing.T) {
			for _, c := range readVectors(t, spec.file) {
				t.Run(c.ID, func(t *testing.T) {
					input := canonicalCall(spec.signature, canonicalWords(t, c.In, spec.args))
					if gas := p.RequiredGas(input); gas != 2000+16*uint64(len(input)) {
						t.Fatalf("gas %d", gas)
					}
					got, err := runTest(p, input, false)
					if name, ok := c.Out["revert"]; ok {
						assertRefusal(t, got, err, name.(string))
						return
					}
					if err != nil {
						t.Fatalf("unexpected revert: %x", got)
					}
					if spec.file == "pmm-integrate" {
						if len(got) != 64 {
							t.Fatalf("integrate returned %d bytes, want two uint256 words", len(got))
						}
						if new(big.Int).SetBytes(got[:32]).Cmp(new(big.Int).SetBytes(got[32:])) > 0 {
							t.Fatal("amountDown exceeds amountUp")
						}
						if c.In["roundUp"].(bool) {
							got = got[32:]
						} else {
							got = got[:32]
						}
					}
					want := canonicalWords(t, c.Out, spec.result)
					if !bytes.Equal(got, want) {
						t.Fatalf("got %s, want %s", new(big.Int).SetBytes(got), new(big.Int).SetBytes(want))
					}
				})
			}
		})
	}
}

func TestSwapVectors(t *testing.T) {
	p := newTestPrecompile(t)
	for _, c := range readVectors(t, "oracle-swap") {
		t.Run(c.ID, func(t *testing.T) {
			inner := canonicalSwapInput(t, c.In)
			input := canonicalCall("quoteSwap(bytes)", canonicalBytes(inner))
			got, err := runTest(p, input, false)
			if gas := p.RequiredGas(input); gas != 2000+16*uint64(len(input)) {
				t.Fatalf("gas %d", gas)
			}
			if name, ok := c.Out["revert"]; ok {
				assertRefusal(t, got, err, name.(string))
				return
			}
			if err != nil {
				t.Fatalf("unexpected revert: %x", got)
			}
			wantInner := canonicalSwapResult(t, c.Out)
			want := canonicalBytes(wantInner)
			if !bytes.Equal(got, want) {
				decoded, e := p.Methods["quoteSwap"].Outputs.Unpack(got)
				if e != nil {
					t.Fatal(e)
				}
				actual := decoded[0].([]byte)
				for i := 0; i < len(wantInner) && i < len(actual); i += 32 {
					if !bytes.Equal(wantInner[i:i+32], actual[i:i+32]) {
						t.Errorf("word %d: got %s, want %s", i/32, new(big.Int).SetBytes(actual[i:i+32]), new(big.Int).SetBytes(wantInner[i:i+32]))
					}
				}
				t.FailNow()
			}
		})
	}
}

func TestVectorIntegrity(t *testing.T) {
	for name, want := range vectorHashes {
		data, err := os.ReadFile("testdata/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256(data)
		if got := hex.EncodeToString(sum[:]); got != want {
			t.Fatal(fmt.Sprintf("%s hash %s, want %s", name, got, want))
		}
	}
}

var vectorHashes = map[string]string{
	"pmm-integrate":    "266cbbab24639ea4b3e6b5d3a714db690bcef5b5d3ee7e8d684400e441ab2894",
	"pmm-solve-trade":  "f550f32ca5bf97d5e314340987e7b586a4e1fdb5de5c480847f360b0e6a182b4",
	"pmm-solve-target": "d5e37d592f2612b8d459ea6abadae8fde945e5838370e1c70b40b9ef1a6cdc4a",
	"oracle-swap":      "e117792eaa67dd50c219fb3e3d20b2fc8b1093fead33507b2c32025cc780ef45",
}

func TestVectorDirectoryOverride(t *testing.T) {
	dir := t.TempDir()
	data := `{"schema":"evoswap-pools-vectors/1","kind":"pmm-integrate","count":"1","cases":[{"id":"external","in":{"v0":"10","v1":"10","v2":"9","piWad":"1000000000000000000","kWad":"0","roundUp":false},"out":{"amount":"1"}}]}`
	if err := os.WriteFile(filepath.Join(dir, "pmm-integrate.json"), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("POOLS_VECTOR_DIR", dir)
	cases := readVectors(t, "pmm-integrate")
	if len(cases) != 1 || cases[0].ID != "external" {
		t.Fatalf("POOLS_VECTOR_DIR ignored: got %d cases, first id %s", len(cases), cases[0].ID)
	}
}
