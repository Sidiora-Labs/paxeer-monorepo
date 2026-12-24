package app

import (
	"context"
	"encoding/binary"
	"errors"
	"log/slog"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
)

// Keep both the JSON-RPC request and scalar answer below the bounded client's
// 4096-byte limits, including JSON-RPC framing and the longest request id.
// No deployed helper is required.
const pauseChunkSize = 32

// pauseInitCode is a contract-creation eth_call. Memory word zero holds
// paused() right-aligned. Each STATICCALL writes into its own result word.
// A revert, empty account or wrong length produces 2 (invalid ABI bool).
func pauseInitCode(pools []pausePool) []byte {
	code := []byte{0x63} // PUSH4
	code = append(code, pauseSelector...)
	code = append(code, 0x60, 0, 0x52) // MSTORE(0, selector)
	for i, pool := range pools {
		offset := uint16(32 * (i + 1))
		code = append(code, 0x60, 32, 0x61) // result size, offset
		code = binary.BigEndian.AppendUint16(code, offset)
		code = append(code, 0x60, 4, 0x60, 28, 0x73) // input size, offset, PUSH20
		code = append(code, common.HexToAddress(pool.address).Bytes()...)
		code = append(code, 0x61, 0x9c, 0x40, 0xfa)     // 40000 gas, STATICCALL
		code = append(code, 0x3d, 0x60, 32, 0x14, 0x16) // success AND (RETURNDATASIZE == 32)
		code = append(code, 0x61)
		code = binary.BigEndian.AppendUint16(code, uint16(len(code)+9))
		code = append(code, 0x57, 0x60, 2, 0x61) // JUMPI valid, else MSTORE(offset, 2)
		code = binary.BigEndian.AppendUint16(code, offset)
		code = append(code, 0x52, 0x5b) // MSTORE, valid: JUMPDEST
	}
	code = append(code, 0x61)
	code = binary.BigEndian.AppendUint16(code, uint16(len(pools)*32))
	return append(code, 0x60, 32, 0xf3) // RETURN(32, result size)
}

type pauseReading struct {
	paused bool
	height int64
}

func (p *pauseObservations) buildBase(ctx context.Context, block pauseBlock, pools []pausePool) *pauseBase {
	base := &pauseBase{block: block, pools: make(map[string]pauseReading, len(pools)), built: time.Now()}
	if prev := p.snapshot.Load(); prev != nil && prev.head.height <= block.height {
		states, err := prev.states(prev.head.height)
		if err == nil {
			for _, pool := range pools {
				if reading, ok := states[pool.address]; ok && reading.height >= pool.height {
					base.pools[pool.address] = reading
				}
			}
		}
	}
	fresh, calls := 0, 0
	failedChunks := 0
	lastErrorClass := ""
	for start := 0; start < len(pools) && ctx.Err() == nil; start += pauseChunkSize {
		chunk := pools[start:min(start+pauseChunkSize, len(pools))]
		msg := ethereum.CallMsg{Data: pauseInitCode(chunk), Gas: 2000000 + uint64(len(chunk))*45000}
		var chunkErr error
		for attempt := 0; attempt < 2 && ctx.Err() == nil; attempt++ {
			bounded, cancel := context.WithTimeout(ctx, pauseReadTimeout)
			calls++
			raw, err := p.rpc.CallContractAtHash(bounded, msg, common.HexToHash(block.hash))
			cancel()
			if err != nil || len(raw) != 32*len(chunk) {
				if err != nil {
					chunkErr = err
				} else {
					chunkErr = errPauseUnavailable
				}
				continue
			}
			valid := 0
			for i, pool := range chunk {
				value, err := pauseBool(raw[32*i : 32*(i+1)])
				if err == nil {
					base.pools[pool.address] = pauseReading{value, block.height}
					valid++
				} else {
					chunkErr = err
				}
			}
			if valid == len(chunk) {
				chunkErr = nil
				break
			}
		}
		if chunkErr != nil {
			failedChunks++
			lastErrorClass = pauseErrorClass(chunkErr)
		}
	}
	if failedChunks != 0 {
		slog.Warn("pause base chunk reads failed", "height", block.height, "failedChunks", failedChunks, "lastErrorClass", lastErrorClass)
	}
	for _, v := range base.pools {
		if v.height == block.height {
			fresh++
		}
	}
	slog.Info("pause base reconciled", "height", block.height, "pools", len(pools), "current", fresh, "carried", len(base.pools)-fresh, "unknown", len(pools)-len(base.pools), "calls", calls, "elapsedMs", time.Since(base.built).Milliseconds())
	return base
}

func pauseErrorClass(err error) string {
	switch {
	case errors.Is(err, context.Canceled):
		return "canceled"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, receipt.ErrQualification):
		return "qualification"
	case errors.Is(err, errPauseUnavailable):
		return "invalid_response"
	default:
		return "transport"
	}
}
