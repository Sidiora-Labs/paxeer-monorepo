package sender

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptrace"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
)

// submit sends the already signed transaction. Reads and receipt checks stay
// on p.rpc. Only placements race both nodes here.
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

	if method == Place {
		return p.submitPlacement(ctx, tx, firstNode, placementOK)
	}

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

func (p *pilot) submitPlacement(ctx context.Context, tx *types.Transaction, first int, placementOK func() bool) error {
	if placementOK != nil && !placementOK() {
		return ErrApproval
	}
	// One deadline for both offers, including any catch-up within this window.
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	start := time.Now()
	type result struct {
		node  int
		err   error
		retry bool
	}
	results := make(chan result, 2)
	clients := [3]*ethclient.Client{1: p.rpc, 2: p.sendRPC}
	// Next stays at the start of the signed window until settlement.
	hasPrefix := tx.Nonce() > p.state.Next
	send := func(node int) {
		err := clients[node].SendTransaction(ctx, tx)
		r := result{node: node, err: err}
		if hasPrefix && err != nil && strings.Contains(strings.ToLower(err.Error()), "nonce too high") {
			select {
			case <-ctx.Done():
			case <-time.After(80 * time.Millisecond):
				r.retry = true
			}
		}
		results <- r
	}
	go send(1)
	go send(2)

	var elapsed [3]time.Duration
	log := func(answer string, node int) {
		if !p.keeper {
			fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=%s node=%d\n", Place, tx.Nonce(), elapsed[first].Milliseconds(), elapsed[3-first].Milliseconds(), answer, node)
		}
	}
	var failure result
	for {
		r := <-results
		elapsed[r.node] = time.Since(start)
		if r.err == nil || knownSubmission(r.err) {
			cancel()
			p.rememberSendNode(r.node)
			if failure.err == nil {
				elapsed[3-r.node] = elapsed[r.node] // time until cancellation
			}
			answer := "ok"
			if r.err != nil {
				answer = "known"
			}
			log(answer, r.node)
			return nil
		}
		// Keep validity checks on the caller's goroutine. A canceled sibling
		// must never inspect the next step or start another request.
		if r.retry && ctx.Err() == nil && placementOK != nil && placementOK() {
			go send(r.node)
			continue
		}
		if failure.err == nil {
			failure = r
			continue
		}
		// Silence dominates any refusal. Only two closed blocks permit
		// addWindow to send the placement again.
		if submissionUnanswered(r.err) || blockClosed(failure.err) {
			failure = r
		}
		log("error", failure.node)
		if submissionUnanswered(failure.err) {
			return fmt.Errorf("ambiguous broadcast: held at submitted awaiting nonce: %w", failure.err)
		}
		return failure.err
	}
}

// sendCancel bounds each attempt independently. The retry uses the same
// signed bytes, and a fresh primary connection when no secondary is present.
func (p *pilot) sendCancel(ctx context.Context, tx *types.Transaction, timeout time.Duration) (error, bool) {
	return p.sendCancelOrdered(ctx, tx, timeout, nil)
}

// Release the next nonce once both requests have left, without waiting for
// replies. A failure before the write must release the next nonce too.
func (p *pilot) sendCancelOrdered(ctx context.Context, tx *types.Transaction, timeout time.Duration, written *sync.WaitGroup) (error, bool) {
	if p.sendMu == nil {
		p.sendMu = new(sync.Mutex)
	}
	p.sendMu.Lock()
	first, second := p.rpc, p.sendRPC
	firstNode, secondNode := 1, 2
	if second != nil && p.preferSend2 && time.Since(p.sendSwitched) < 60*time.Second {
		first, second = second, first
		firstNode, secondNode = 2, 1
	}
	p.sendMu.Unlock()

	ctx = context.WithValue(ctx, submission{}, true)
	try := func(ctx context.Context, client *ethclient.Client) error {
		attempt, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		if written != nil {
			done := sync.OnceFunc(written.Done)
			defer done()
			attempt = httptrace.WithClientTrace(attempt, &httptrace.ClientTrace{
				WroteRequest: func(httptrace.WroteRequestInfo) { done() },
			})
		}
		for {
			err := client.SendTransaction(attempt, tx)
			if err == nil || !strings.Contains(strings.ToLower(err.Error()), "nonce too high") {
				return err
			}
			// This front can catch up independently of a silent sibling.
			select {
			case <-attempt.Done():
				return attempt.Err()
			case <-time.After(80 * time.Millisecond):
			}
		}
	}
	if second != nil {
		// Only acceptance, proof of mining or the attempt/step deadline
		// can cut short an unanswered write. A refusal cannot win the race.
		type result struct {
			node int
			err  error
			ms   int64
		}
		both, cancel := context.WithCancel(ctx)
		defer cancel()
		results := make(chan result, 2)
		var sends sync.WaitGroup
		send := func(node int, client *ethclient.Client) {
			started := time.Now()
			err := try(both, client)
			results <- result{node, err, time.Since(started).Milliseconds()}
		}
		sends.Go(func() { send(firstNode, first) })
		sends.Go(func() { send(secondNode, second) })
		var elapsed [3]int64
		var failure error
		winner := 0
		for range 2 {
			r := <-results
			elapsed[r.node] = r.ms
			if r.err == nil || knownSubmission(r.err) {
				if winner == 0 {
					winner = r.node
					cancel()
					p.rememberSendNode(winner)
				}
			} else if failure == nil || submissionUnanswered(failure) {
				failure = r.err
			}
		}
		sends.Wait()
		answer, node := "error", secondNode
		if winner != 0 {
			answer, node, failure = "ok", winner, nil
		}
		if !p.keeper {
			fmt.Printf("send switched method=%s nonce=%d first_ms=%d second_ms=%d answer=%s node=%d\n", CancelClient, tx.Nonce(), elapsed[firstNode], elapsed[secondNode], answer, node)
		}
		return failure, true
	}
	started := time.Now()
	err := try(ctx, first)
	if err == nil || knownSubmission(err) {
		p.rememberSendNode(firstNode)
		return nil, false
	}
	if ctx.Err() != nil || !submissionUnanswered(err) {
		return err, false
	}
	firstMS := time.Since(started).Milliseconds()
	secondStarted := time.Now()
	retryCtx, retryCancel := context.WithTimeout(ctx, timeout)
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
