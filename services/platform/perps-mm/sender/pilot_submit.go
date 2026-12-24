package sender

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
)

// submit sends the already signed transaction. Reads and receipt checks stay
// on p.rpc. A failed first write is retried with the same bytes only when the
// placement is still valid at the handoff point.
func (p *pilot) submit(ctx context.Context, tx *types.Transaction, method Method, placementOK func() bool) error {
	if p.sendRPC == nil {
		return p.rpc.SendTransaction(ctx, tx)
	}
	if p.sendMu == nil {
		p.sendMu = new(sync.Mutex)
	}

	p.sendMu.Lock()
	firstIsSecond := p.preferSend2 && time.Since(p.sendSwitched) < 60*time.Second
	if p.preferSend2 && !firstIsSecond {
		p.preferSend2 = false
	}
	first := p.rpc
	firstNode := 1
	second := p.sendRPC
	secondNode := 2
	if firstIsSecond {
		first, second = second, first
		firstNode, secondNode = 2, 1
	}
	p.sendMu.Unlock()

	started := time.Now()
	firstCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	err := first.SendTransaction(firstCtx, tx)
	cancel()
	firstMS := time.Since(started).Milliseconds()
	if err == nil {
		p.rememberSendNode(firstNode)
		return nil
	}
	if !submissionMaySwitch(err) || placementOK != nil && !placementOK() {
		if submissionUnanswered(err) {
			return fmt.Errorf("ambiguous broadcast: held at submitted awaiting nonce: %w", err)
		}
		return err
	}

	secondStarted := time.Now()
	secondCtx, secondCancel := context.WithTimeout(ctx, 2*time.Second)
	secondErr := second.SendTransaction(secondCtx, tx)
	secondCancel()
	secondMS := time.Since(secondStarted).Milliseconds()
	answer := "error"
	if secondErr == nil {
		answer = "ok"
		p.rememberSendNode(secondNode)
	} else if knownSubmission(secondErr) {
		answer = "known"
		p.rememberSendNode(secondNode)
	}
	if !p.keeper {
		fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=%s node=%d\n", method, tx.Nonce(), firstMS, secondMS, answer, secondNode)
	}

	// Once the first write had no answer, every listed admission response is
	// compatible with that write arriving later. The receipt decides.
	if submissionUnanswered(err) {
		return nil
	}
	if secondErr == nil || knownSubmission(secondErr) {
		return nil
	}
	if blockClosed(secondErr) && blockClosed(err) {
		return secondErr
	}
	return secondErr
}

// sendCancel bounds each attempt independently. The retry uses the same
// signed bytes, and a fresh primary connection when no secondary is present.
func (p *pilot) sendCancel(ctx context.Context, tx *types.Transaction, timeout time.Duration) (error, bool) {
	if p.sendMu == nil {
		p.sendMu = new(sync.Mutex)
	}
	p.sendMu.Lock()
	prefer2 := p.preferSend2 && time.Since(p.sendSwitched) < 60*time.Second
	first, second := p.rpc, p.sendRPC
	firstNode, secondNode := 1, 2
	if prefer2 {
		first, second = second, first
		firstNode, secondNode = 2, 1
	}
	p.sendMu.Unlock()
	baseCtx := context.WithoutCancel(ctx)
	try := func(client *ethclient.Client, d time.Duration) error {
		attempt := context.WithValue(ctx, submission{}, true)
		attempt, cancel := context.WithTimeout(attempt, d)
		defer cancel()
		return client.SendTransaction(attempt, tx)
	}
	started := time.Now()
	err := try(first, timeout)
	if err == nil || knownSubmission(err) {
		p.rememberSendNode(firstNode)
		return nil, false
	}
	if !submissionUnanswered(err) {
		return err, false
	}
	firstMS := time.Since(started).Milliseconds()
	if second != nil {
		secondStarted := time.Now()
		retryCtx := context.WithValue(baseCtx, submission{}, true)
		retryCtx, retryCancel := context.WithTimeout(retryCtx, 1500*time.Millisecond)
		err2 := second.SendTransaction(retryCtx, tx)
		retryCancel()
		secondMS := time.Since(secondStarted).Milliseconds()
		answer := "error"
		if err2 == nil || knownSubmission(err2) {
			answer = "ok"
			p.rememberSendNode(secondNode)
		}
		if !p.keeper {
			fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=%s node=%d\n", CancelClient, tx.Nonce(), firstMS, secondMS, answer, secondNode)
		}
		if err2 == nil || knownSubmission(err2) {
			return nil, true
		}
		return err2, true
	}
	secondStarted := time.Now()
	retryCtx := context.WithValue(baseCtx, submission{}, true)
	retryCtx, retryCancel := context.WithTimeout(retryCtx, 1500*time.Millisecond)
	defer retryCancel()
	base, _ := http.DefaultTransport.(*http.Transport)
	transport := http.DefaultTransport
	if base != nil {
		clone := base.Clone()
		clone.DisableKeepAlives = true
		transport = clone
	}
	client := &http.Client{Transport: transport}
	conn, dialErr := gethrpc.DialOptions(retryCtx, p.cfg.RPC, gethrpc.WithHTTPClient(client))
	if dialErr != nil {
		if !p.keeper {
			fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=error node=1\n", CancelClient, tx.Nonce(), firstMS, time.Since(secondStarted).Milliseconds())
		}
		return dialErr, true
	}
	defer conn.Close()
	err = ethclient.NewClient(conn).SendTransaction(retryCtx, tx)
	answer := "error"
	if err == nil || knownSubmission(err) {
		answer = "ok"
	}
	if !p.keeper {
		fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=%s node=1\n", CancelClient, tx.Nonce(), firstMS, time.Since(secondStarted).Milliseconds(), answer)
	}
	if err == nil || knownSubmission(err) {
		return nil, true
	}
	return err, true
}

func (p *pilot) rememberSendNode(node int) {
	p.sendMu.Lock()
	defer p.sendMu.Unlock()
	if node == 2 {
		p.preferSend2 = true
		p.sendSwitched = time.Now()
	} else {
		if p.preferSend2 {
			p.preferSend2 = false
			p.sendSwitched = time.Now()
		}
	}
}

func knownSubmission(err error) bool {
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "already known") || strings.Contains(s, "nonce too low") || strings.Contains(s, "nonce already pending") || strings.Contains(s, "held at submitted awaiting nonce")
}

func submissionUnanswered(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		return true
	}
	var httpErr gethrpc.HTTPError
	if errors.As(err, &httpErr) {
		return httpErr.StatusCode == 429 || httpErr.StatusCode == 502 || httpErr.StatusCode == 503 || httpErr.StatusCode == 504
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "timeout") || strings.Contains(s, "connection reset") || strings.Contains(s, "connection refused") || strings.Contains(s, "status code 429") || strings.Contains(s, "status code 502") || strings.Contains(s, "status code 503") || strings.Contains(s, "status code 504")
}

func submissionMaySwitch(err error) bool {
	return submissionUnanswered(err)
}
