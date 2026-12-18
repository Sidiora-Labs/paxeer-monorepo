// Command feed submits native observations to a disposable loopback validator.
package main

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	feed "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	codec "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/tx"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/tx/signing"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
func number(s string) uint64 { n, err := strconv.ParseUint(s, 10, 64); check(err); return n }
func main() {
	endpoint := os.Getenv("NODE")
	if !regexp.MustCompile(`^tcp://127\.0\.0\.1:[0-9]+$`).MatchString(endpoint) {
		log.Fatal("loopback required")
	}
	_, err := os.Stat(".localnode")
	check(err)
	data, err := os.ReadFile("feeder.hex")
	check(err)
	key, err := hex.DecodeString(strings.TrimSpace(string(data)))
	if err != nil || len(key) != 32 {
		log.Fatal("invalid fixture key")
	}
	priv := secp256k1.PrivKey{Key: key}
	pub, err := codec.NewAnyWithValue(priv.PubKey())
	check(err)
	client := http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for seq := number(os.Getenv("SEQ")); ; seq++ {
		raw, err := os.ReadFile("btc")
		check(err)
		btc := strings.TrimSpace(string(raw))
		number(btc)
		ms := uint64(time.Now().UnixMilli())
		msg := &feed.MsgSubmitPrices{Feeder: os.Getenv("TEST_ACCOUNT")}
		for id, price := range []string{btc, "3000", "150", "30", "15", "250", "120", "20000", "2500", "5000", "170", "1", "1", "25", "1", "1", "10", "600"} {
			scaled := price + "000000000000000000"
			msg.Observations = append(msg.Observations, feed.Observation{MarketId: uint64(id), Sequence: ms, IndexPrice: scaled, MarkPrice: scaled, SourceTimestampMs: ms})
		}
		anyMsg, err := codec.NewAnyWithValue(msg)
		check(err)
		body, err := (&tx.TxBody{Messages: []*codec.Any{anyMsg}}).Marshal()
		check(err)
		single := &tx.ModeInfo_Single{Mode: signing.SignMode_SIGN_MODE_DIRECT}
		signer := &tx.SignerInfo{PublicKey: pub, Sequence: seq, ModeInfo: &tx.ModeInfo{Sum: &tx.ModeInfo_Single_{Single: single}}}
		auth, err := (&tx.AuthInfo{SignerInfos: []*tx.SignerInfo{signer}, Fee: &tx.Fee{GasLimit: 2000000}}).Marshal()
		check(err)
		doc, err := (&tx.SignDoc{BodyBytes: body, AuthInfoBytes: auth, ChainId: "hyperpax_125-1", AccountNumber: number(os.Getenv("ACCOUNT"))}).Marshal()
		check(err)
		sig, err := priv.Sign(doc)
		check(err)
		payload, err := (&tx.TxRaw{BodyBytes: body, AuthInfoBytes: auth, Signatures: [][]byte{sig}}).Marshal()
		check(err)
		resp, err := client.Get("http" + endpoint[3:] + "/broadcast_tx_commit?tx=0x" + hex.EncodeToString(payload))
		if err != nil {
			log.Fatal("fixture broadcast failed")
		}
		var result struct {
			Height, Hash string
			Check        struct {
				Code int
				Log  string
			} `json:"check_tx"`
			Exec struct {
				Code int
				Log  string
			} `json:"tx_result"`
		}
		err = json.NewDecoder(resp.Body).Decode(&result)
		resp.Body.Close()
		check(err)
		r := result
		fmt.Println(ms, btc, seq, r.Height, r.Hash, r.Check.Code, r.Exec.Code)
		if r.Height == "" || r.Height == "0" || r.Check.Code != 0 || r.Exec.Code != 0 {
			log.Fatal("rejected observation ", r.Check.Code, r.Exec.Code)
		}
		time.Sleep(300 * time.Millisecond)
	}
}
