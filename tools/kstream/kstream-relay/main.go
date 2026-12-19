package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"hash/crc32"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"golang.org/x/sys/unix"
)

var table = crc32.MakeTable(crc32.Castagnoli)

func frame(f *os.File, off int64) ([]byte, int64, error) {
	var h [8]byte
	if _, err := f.ReadAt(h[:], off); err != nil {
		return nil, off, err
	}
	size := binary.BigEndian.Uint32(h[4:])
	if size < 2 || size > wal.MaxEntrySize {
		return nil, off, errors.New("invalid frame size")
	}
	b := make([]byte, size)
	if _, err := f.ReadAt(b, off+8); err != nil {
		return nil, off, err
	}
	if crc32.Checksum(b, table) != binary.BigEndian.Uint32(h[:]) {
		return nil, off, wal.ErrChecksum
	}
	return b, off + 8 + int64(size), nil
}

var local = http.Client{
	Timeout:       time.Second,
	Transport:     &http.Transport{MaxConnsPerHost: 4, MaxIdleConnsPerHost: 4},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func confirm(url string, a *wal.Accept) (bool, error) {
	r, err := codec.DecodeReceipt(a.Receipt)
	if err != nil {
		return false, err
	}
	if r.GlobalSequence != a.Seq || binary.BigEndian.Uint64(r.BatchID[24:]) != a.Height || r.SequencerSignature == nil {
		return false, errors.New("receipt identity")
	}
	hash := fmt.Sprintf("0x%x", r.ActivityID)
	req := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"pax_sequencerReceipt","params":["%s"]}`, hash)
	for i := 0; i < 6; i++ {
		if i > 0 {
			time.Sleep(time.Millisecond << i)
		}
		res, err := local.Post(url, "application/json", bytes.NewBufferString(req))
		if err != nil {
			continue
		}
		var reply struct {
			Result struct{ Rung, Receipt, TxHash, Seq string }
		}
		err = json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(&reply)
		res.Body.Close()
		if err != nil {
			return false, err
		}
		v := reply.Result
		switch v.Rung {
		case "receipted", "committed":
			if v.TxHash != hash || v.Seq != fmt.Sprintf("0x%x", a.Seq) || v.Receipt != fmt.Sprintf("0x%x", a.Receipt) {
				return false, errors.New("released receipt mismatch")
			}
			return true, nil
		case "", "submitted":
		default:
			return false, errors.New("unknown receipt rung")
		}
	}
	return false, nil
}

type item struct {
	id, seq uint64
	p       feed.Packet
}
type ring struct {
	sync.Mutex
	queue       []item
	size, limit int
	id, evicted uint64
	ack         atomic.Uint64
	wake        chan struct{}
}

func (q *ring) push(p feed.Packet, seq uint64) {
	q.Lock()
	defer q.Unlock()
	q.id++
	q.queue = append(q.queue, item{q.id, seq, p})
	q.size += len(p.Entry)
	for q.size > q.limit || len(q.queue) > 16384 {
		a := q.queue[0]
		q.size -= len(a.p.Entry)
		if a.seq > q.evicted {
			q.evicted = a.seq
		}
		q.queue[0] = item{}
		q.queue = q.queue[1:]
	}
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

// Keep in-flight entries until durable acknowledgement. Eviction never waits for I/O.
func (q *ring) batch(head uint64) ([]feed.Packet, uint64) {
	q.Lock()
	defer q.Unlock()
	var packets []feed.Packet
	var id uint64
	size := 0
	if q.evicted > head {
		packets = append(packets, feed.Packet{Gap: "overflow", Last: q.evicted})
		head = q.evicted
	}
	for _, a := range q.queue {
		if a.seq != 0 && a.seq <= head {
			id = a.id
			continue
		}
		if a.seq > head+1 && a.p.Gap == "" {
			packets = append(packets, feed.Packet{Gap: "wal", Last: a.seq - 1})
		}
		packets = append(packets, a.p)
		id = a.id
		if a.seq != 0 {
			head = a.seq
		}
		size += len(a.p.Entry)
		if size >= 512<<10 || len(packets) >= 128 {
			break
		}
	}
	return packets, id
}
func (q *ring) remove(id uint64) {
	q.Lock()
	defer q.Unlock()
	for len(q.queue) > 0 && q.queue[0].id <= id {
		q.size -= len(q.queue[0].p.Entry)
		q.queue[0] = item{}
		q.queue = q.queue[1:]
	}
}
func (q *ring) session(addr, secret, pin string, roots *x509.CertPool) error {
	cfg := &tls.Config{MinVersion: tls.VersionTLS13, RootCAs: roots, VerifyConnection: func(cs tls.ConnectionState) error {
		if fmt.Sprintf("%x", sha256.Sum256(cs.PeerCertificates[0].RawSubjectPublicKeyInfo)) != pin {
			return errors.New("server pin mismatch")
		}
		return nil
	}}
	c, err := tls.DialWithDialer(&net.Dialer{Timeout: 4 * time.Second}, "tcp", addr, cfg)
	if err != nil {
		return err
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(10 * time.Second))
	if err = feed.Send(c, feed.Handshake{V: 1, Secret: secret}); err != nil {
		return err
	}
	var sent uint64
	for {
		var a feed.Ack
		if err = feed.Receive(c, &a, 128); err != nil {
			return err
		}
		q.ack.Store(a.Head)
		q.remove(sent)
		batch, id := q.batch(a.Head)
		if len(batch) == 0 {
			q.remove(id)
			select {
			case <-q.wake:
				batch, id = q.batch(a.Head)
			case <-time.After(4 * time.Second):
			}
		}
		c.SetDeadline(time.Now().Add(10 * time.Second))
		if err = feed.Send(c, batch); err != nil {
			return err
		}
		sent = id
	}
}
func (q *ring) connect(addr, secret, pin string, roots *x509.CertPool) {
	for delay := 100 * time.Millisecond; ; delay = min(delay*2, 5*time.Second) {
		start := time.Now()
		err := q.session(addr, secret, pin, roots)
		if time.Since(start) > 10*time.Second {
			delay = 100 * time.Millisecond
		}
		log.Print(err)
		time.Sleep(delay)
	}
}

// Batch only frames already readable. Never wait for the next acceptance
// to start confirmation, and always publish results in WAL order.
type pending struct {
	entry  []byte
	accept *wal.Accept
}

func flush(batch []pending, url string, q *ring) error {
	var wg sync.WaitGroup
	type result struct {
		packet feed.Packet
		err    error
	}
	var results [4]result
	for i, job := range batch {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := confirm(url, job.accept)
			results[i].err = err
			if ok {
				results[i].packet = feed.Packet{Entry: job.entry, At: time.Now().UnixMilli()}
			} else {
				results[i].packet = feed.Packet{Gap: "unconfirmed", Last: job.accept.Seq}
			}
		}()
	}
	wg.Wait()
	for i, job := range batch {
		if results[i].err != nil {
			return results[i].err
		}
		q.push(results[i].packet, job.accept.Seq)
	}
	clear(batch)
	return nil
}

func follow(dir, url string, q *ring, check bool) error {
	var fd int
	if !check {
		var err error
		fd, err = unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
		if err != nil {
			return err
		}
		defer unix.Close(fd)
		if _, err = unix.InotifyAddWatch(fd, dir, unix.IN_MODIFY|unix.IN_CREATE|unix.IN_MOVED_TO|unix.IN_MOVE_SELF|unix.IN_DELETE_SELF); err != nil {
			return err
		}
	}
	var changes [4096]byte
	batch := make([]pending, 0, 4)
	drain := func() error {
		if len(batch) == 0 {
			return nil
		}
		err := flush(batch, url, q)
		batch = batch[:0]
		return err
	}
	path := filepath.Join(dir, "head.seg")
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer func() { f.Close() }()
	var offset int64
	var last uint64
	counts := map[string]int{}
	for {
		b, end, err := frame(f, offset)
		if err == io.EOF {
			if check {
				return json.NewEncoder(os.Stdout).Encode(counts)
			}
			if err := drain(); err != nil {
				return err
			}
			info, err := f.Stat()
			if err != nil {
				return err
			}
			if info.Size() < offset {
				return errors.New("WAL truncated")
			}
			cur, err := os.Stat(path)
			if err != nil && !os.IsNotExist(err) {
				return err
			}
			if cur != nil && !os.SameFile(info, cur) {
				if info.Size() != offset {
					if _, _, err = frame(f, offset); err != nil {
						return wal.ErrTorn
					}
					continue
				}
				next, err := os.Open(path)
				if err != nil {
					return err
				}
				f.Close()
				f = next
				offset = 0
				continue
			}
			// Notifications are hints. Recheck the inode and offset even
			// after queue overflow or a missed wakeup.
			n, err := unix.Poll([]unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}, 1000)
			if err != nil && err != unix.EINTR {
				return err
			}
			if n > 0 {
				if _, err = unix.Read(fd, changes[:]); err != nil && err != unix.EAGAIN && err != unix.EINTR {
					return err
				}
			}
			continue
		}
		if err != nil {
			return err
		}
		e, err := wal.DecodeEntry(b)
		if err != nil {
			return err
		}
		offset = end
		counts[e.Kind().String()]++
		if check {
			if a, ok := e.(*wal.Accept); ok {
				if _, err = codec.DecodeReceipt(a.Receipt); err != nil {
					return err
				}
			}
			continue
		}
		if _, ok := e.(*wal.Accept); !ok {
			if err := drain(); err != nil {
				return err
			}
		}
		switch a := e.(type) {
		case *wal.Lease:
			continue
		case *wal.Accept:
			if a.Seq <= last {
				return errors.New("non-increasing WAL")
			}
			last = a.Seq
			if a.Seq <= q.ack.Load() {
				continue
			}
			if len(b) > 256<<10 {
				if err := drain(); err != nil {
					return err
				}
			}
			batch = append(batch, pending{b, a})
			if len(batch) == cap(batch) || len(b) > 256<<10 {
				if err := drain(); err != nil {
					return err
				}
			}
			continue
		case *wal.Seal:
			if a.ToSeq < q.ack.Load() {
				continue
			}
		case *wal.Committed:
			if a.LastSeq < q.ack.Load() {
				continue
			}
			// A restart may find only marks in a fresh head, with the
			// preceding sealed segment already pruned.
			if a.LastSeq > last && a.LastSeq > q.ack.Load() {
				q.push(feed.Packet{Gap: "wal", Last: a.LastSeq}, a.LastSeq)
				last = a.LastSeq
			}
		case *wal.Open:
		default:
			return errors.New("unknown entry")
		}
		q.push(feed.Packet{Entry: b, At: time.Now().UnixMilli()}, 0)
	}
}
func main() {
	dir := flag.String("wal", "", "WAL directory")
	check := flag.Bool("check", false, "count head entries offline")
	port := flag.Uint("port", 8647, "loopback receipt port")
	addr := flag.String("hub", "127.0.0.1:9443", "hub TLS address")
	secret := flag.String("secret", "secret", "private credential file")
	ca := flag.String("ca", "hub.crt", "trusted certificate file")
	pin := flag.String("pin", "", "SHA256 of server public key info in hex")
	mb := flag.Int("ring", 32, "ring MiB (8-48)")
	flag.Parse()
	if *dir == "" {
		log.Fatal("missing WAL directory")
	}
	q := &ring{wake: make(chan struct{}, 1), limit: *mb << 20}
	if !*check {
		s, err := feed.Secret(*secret)
		if err != nil {
			log.Fatal(err)
		}
		pem, err := os.ReadFile(*ca)
		if err != nil {
			log.Fatal(err)
		}
		roots := x509.NewCertPool()
		if !roots.AppendCertsFromPEM(pem) || len(*pin) != 64 || *mb < 8 || *mb > 48 {
			log.Fatal("invalid configuration")
		}
		go q.connect(*addr, s, *pin, roots)
	}
	if err := follow(*dir, fmt.Sprintf("http://127.0.0.1:%d", *port), q, *check); err != nil {
		log.Fatal(err)
	}
}
