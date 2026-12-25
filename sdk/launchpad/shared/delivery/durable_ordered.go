package delivery

import (
	"context"
	"errors"
	"reflect"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

// ConsumeOrderedWithDurableAck is the candle-service variant of ConsumeOrdered.
// It commits with synchronous_commit disabled, wakes the post-commit relay,
// flushes WAL explicitly, and acknowledges only after the flush succeeds.
func (s *Store) ConsumeOrderedWithDurableAck(ctx context.Context, consumer, generation, subject string, wire []byte, d BrokerDelivery, h ConsumeHooks) error {

	if !token.MatchString(consumer) || !token.MatchString(generation) || d == nil || h.Guard == nil || h.Effect == nil || h.Advance == nil {
		return errors.New("delivery: ordered hooks required")
	}
	wire = append([]byte(nil), wire...)
	e, err := Decode(wire, s.policy, subject)
	if err != nil {
		if len(wire) <= MaxEnvelopeBytes && len(subject) <= 256 && subjectToken.MatchString(subject) {
			class := InnerSchema
			if errors.Is(err, ErrIntegrity) {
				class = IdentityConflict
			}
			if errors.Is(err, ErrAuthorization) {
				class = Authority
			}
			publicationID := e.EventID
			if !token.MatchString(publicationID) {
				publicationID = ""
			}
			qerr := s.QuarantineAfterRollback(ctx, QuarantineInput{ConsumerID: consumer, Generation: generation, Subject: subject, PublicationID: publicationID, Wire: wire, WireSHA256: accounting.Digest(Hash(wire)), Class: class, EvidenceDigest: accounting.Digest(Hash(wire))}, nil)
			if qerr != nil {
				return errors.Join(err, qerr)
			}
		}
		return err
	}
	partitions := &PartitionStore{pool: s.pool, schema: s.schema}
	for attempt := 0; attempt < 3; attempt++ {
		if err = ctx.Err(); err != nil {
			return err
		}
		var g GuardedPosition
		tx, beginErr := s.pool.Begin(ctx)
		if beginErr != nil {
			return beginErr
		}
		// Candle projection transactions publish after commit. Keep their commit
		// off the log-disk path, then flush explicitly before broker ACK.
		if _, beginErr = tx.Exec(ctx, "SET LOCAL synchronous_commit = off"); beginErr != nil {
			rollbackBounded(tx)
			return beginErr
		}
		err = func() error {
			if epochErr := s.assertEpochTx(ctx, tx); epochErr != nil {
				return epochErr
			}
			publication, decodeErr := accounting.DecodePublicationV1(e.Payload)
			if decodeErr != nil {
				return &IntegrityFailure{Class: InnerSchema, Cause: decodeErr}
			}
			var guardErr error
			g, guardErr = h.Guard(ctx, tx, e)
			if guardErr != nil {
				return guardErr
			}
			if g.Lease.Key.ConsumerID != consumer || g.Lease.Key.ProjectionGeneration != generation {
				return &IntegrityFailure{Class: PartitionBinding, Cause: ErrIntegrity}
			}
			pools := []string{}
			if publication.Fill != nil {
				pools = append(pools, publication.Fill.PoolAddress)
			}
			bindingError := func() error {
				return &IntegrityFailure{Class: PartitionBinding, AffectedPools: pools, EvidenceDigest: accounting.Digest(Hash(e.Payload)), Cause: ErrIntegrity}
			}
			if publication.PublicationID != e.EventID || subject != "accounting."+publication.Facet+".v1" {
				return bindingError()
			}
			matched := false
			for _, p := range publication.Positions {
				if reflect.DeepEqual(p, g.Position) {
					matched = true
					break
				}
			}
			if !matched || g.Position.SourceOrder.ChainID != "125" || g.Position.SourceOrder.Height != e.SourceOrder.Height || g.Position.SourceOrder.TransactionIndex != e.SourceOrder.TransactionIndex || g.Position.SourceOrder.LogIndex != e.SourceOrder.LogIndex {
				return bindingError()
			}
			checked, checkErr := partitions.CheckAndLockTx(ctx, tx, g.Lease, g.Position)
			if checkErr != nil {
				return checkErr
			}
			if checked.DuplicateCommitted != g.DuplicateCommitted {
				return bindingError()
			}
			tag, insertErr := tx.Exec(ctx, "INSERT INTO "+s.table("delivery_inbox")+"(consumer_id,projection_generation,event_id,envelope_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", consumer, generation, e.EventID, Hash(wire))
			if insertErr != nil {
				return insertErr
			}
			if tag.RowsAffected() == 1 {
				if g.DuplicateCommitted {
					return bindingError()
				}
				if effectErr := h.Effect(ctx, tx, e, g); effectErr != nil {
					return effectErr
				}
			} else {
				var existing string
				if readErr := tx.QueryRow(ctx, "SELECT envelope_hash FROM "+s.table("delivery_inbox")+" WHERE consumer_id=$1 AND projection_generation=$2 AND event_id=$3", consumer, generation, e.EventID).Scan(&existing); readErr != nil {
					return readErr
				}
				if existing != Hash(wire) || !g.DuplicateCommitted {
					return bindingError()
				}
			}
			if advanceErr := h.Advance(ctx, tx, e, g); advanceErr != nil {
				return advanceErr
			}
			if epochErr := s.assertEpochTx(ctx, tx); epochErr != nil {
				return epochErr
			}
			if fenceErr := partitions.verifyCommitTx(ctx, tx, g); fenceErr != nil {
				return fenceErr
			}
			if h.BeforeCommit != nil {
				if err := h.BeforeCommit(ctx, tx); err != nil {
					return err
				}
			}
			return tx.Commit(ctx)
		}()
		rollbackBounded(tx)
		if err == nil {
			if !g.DuplicateCommitted && h.AfterCommit != nil {
				h.AfterCommit()
			}
			// A non-transactional logical message with flush=true forces WAL
			// through the log writer up to this committed transaction.
			if _, err := s.pool.Exec(ctx, "SELECT pg_catalog.pg_logical_emit_message(false, '', '', true)"); err != nil {
				return err
			}
			return d.Ack(ctx)
		}
		var integrity *IntegrityFailure
		if errors.As(err, &integrity) {
			if !poisonClass(integrity.Class) {
				return err
			}
			evidence := integrity.EvidenceDigest
			if evidence == "" {
				evidence = accounting.Digest(Hash(wire))
			}
			in := QuarantineInput{ConsumerID: consumer, Generation: generation, Subject: subject, PublicationID: e.EventID, Wire: wire, WireSHA256: accounting.Digest(Hash(wire)), Class: integrity.Class, AffectedPools: append([]string(nil), integrity.AffectedPools...), EvidenceDigest: evidence}
			if validConsumerKey(g.Lease.Key) {
				lease := g.Lease
				in.Lease = &lease
			}
			if qerr := s.QuarantineAfterRollback(ctx, in, h.Freeze); qerr != nil {
				return errors.Join(err, qerr)
			}
			return err
		}
		if !retryWholeTransaction(err) || attempt == 2 {
			return err
		}
		timer := time.NewTimer(time.Duration(attempt+1) * 25 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	return err
}
