// Package kernel reads the chain 125 acceptance stream. It has no storage authority.
package kernel

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

type Log struct {
	Ord     *uint32
	Address common.Address
	Topics  []common.Hash
	Data    hexutil.Bytes
}

type Frame struct {
	Native                                          bool
	V                                               int
	Type, Reason                                    string
	Chain                                           json.Number
	HeadSeq, OldestSeq, Seq, Height, Index, LastSeq uint64
	FromSeq, ToSeq                                  uint64
	Hash                                            common.Hash
	From                                            common.Address
	Status                                          int
	Logs                                            []Log
	RelayedAtMs                                     int64
}

type Counters struct {
	Native, EVM, Gaps, Reconnects, Skipped atomic.Uint64
}

type Reader struct {
	Stats      *Counters
	URL, Token string
}

func (r Reader) Run(ctx context.Context, receive func(Frame) bool, reset func()) {
	var cursor uint64
	if r.Stats == nil {
		r.Stats = new(Counters)
	}
	for ctx.Err() == nil {
		err := r.read(ctx, &cursor, receive)
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, errGap) {
			r.Stats.Gaps.Add(1)
			cursor = 0
		}
		reset()
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
			r.Stats.Reconnects.Add(1)
		}
	}
}

var errGap = errors.New("stream discontinuity")

func (r Reader) read(parent context.Context, cursor *uint64, receive func(Frame) bool) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	timer := time.AfterFunc(3*time.Second, cancel)
	defer timer.Stop()
	u, err := url.Parse(r.URL)
	if err != nil {
		return err
	}
	query := u.Query()
	if *cursor > 0 {
		query.Set("from", strconv.FormatUint(*cursor+1, 10))
	}
	u.RawQuery = query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	if r.Token != "" {
		if u.Scheme != "https" {
			return errors.New("stream token requires secure transport")
		}
		req.Header.Set("Authorization", "Bearer "+r.Token)
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New("stream unavailable")
	}
	scan := bufio.NewScanner(res.Body)
	scan.Buffer(nil, 4<<20)
	var hello bool
	var head uint64
	for scan.Scan() {
		line, ok := strings.CutPrefix(scan.Text(), "data:")
		if !ok {
			continue
		}
		var f Frame
		if json.Unmarshal([]byte(line), &f) != nil || f.V != 1 {
			return errGap
		}
		timer.Reset(3 * time.Second)
		if !hello {
			if f.Type != "hello" || f.Chain.String() != "125" {
				return errGap
			}
			hello = true
			head = f.HeadSeq
			if *cursor == 0 {
				*cursor = head
			}
			if *cursor > head || *cursor+1 < f.OldestSeq {
				return errGap
			}
			continue
		}
		switch f.Type {
		case "tx":
			if f.Seq != *cursor+1 {
				return errGap
			}
			*cursor = f.Seq
			if f.Native {
				r.Stats.Native.Add(1)
				continue
			}
			r.Stats.EVM.Add(1)
			if f.Seq <= head || f.Status == 0 {
				continue
			}
			if f.Height == 0 || f.Hash == (common.Hash{}) || f.Status != 1 {
				return errGap
			}
			age := time.Now().UnixMilli() - f.RelayedAtMs
			if age > 10_000 || age < -1000 {
				continue
			}
			if !receive(f) {
				return errGap
			}
		case "gap":
			if f.Reason != "unconfirmed" || f.FromSeq != *cursor+1 || f.ToSeq < f.FromSeq {
				return errGap
			}
			r.Stats.Skipped.Add(f.ToSeq - f.FromSeq + 1)
			*cursor = f.ToSeq
		case "open", "seal", "committed":
			if f.LastSeq > *cursor {
				return errGap
			}
		default:
			return errGap
		}
	}
	return scan.Err()
}
