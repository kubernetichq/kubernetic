package app

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"maps"
	"sync"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// fakeStore is a SessionStore in memory, which fails while err is set.
type fakeStore struct {
	mu      sync.Mutex
	records map[string][]byte
	err     error
}

func (f *fakeStore) Get(_ context.Context, name string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.records[name], f.err
}

func (f *fakeStore) List(context.Context) (map[string][]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return maps.Clone(f.records), f.err
}

func (f *fakeStore) Apply(_ context.Context, put map[string][]byte, remove []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	maps.Copy(f.records, put)
	for _, name := range remove {
		delete(f.records, name)
	}
	return nil
}

func (f *fakeStore) fail(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.err = err
}

func (f *fakeStore) set(name string, record []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.records[name] = record
}

func (f *fakeStore) held() map[string][]byte {
	f.mu.Lock()
	defer f.mu.Unlock()
	return maps.Clone(f.records)
}

var testKey = bytes.Repeat([]byte("k"), MinSessionKey)

// keptSessions is the portal as a process: a restart is another of them on
// the same store.
func keptSessions(t *testing.T, store SessionStore, idp IdentityProvider, key []byte) *Sessions {
	t.Helper()
	s := NewSessions(idp, time.Hour, nil)
	if err := s.Keep(store, key, slog.New(slog.NewTextHandler(io.Discard, nil))); err != nil {
		t.Fatal(err)
	}
	return s
}

func signIn(t *testing.T, s *Sessions) string {
	t.Helper()
	id, _ := s.BeginLogin("/")
	sid, _, err := s.CompleteLogin(context.Background(), id, id, "good")
	if err != nil {
		t.Fatal(err)
	}
	// What the sign-in began in the background, done by now.
	s.flush()
	return sid
}

func TestSessionsKeptThroughRestart(t *testing.T) {
	ctx := context.Background()
	store := &fakeStore{records: map[string][]byte{}}
	idp := &fakeIdP{refresh: "r3fresh"}
	sid := signIn(t, keptSessions(t, store, idp, testKey))

	// Nothing the store holds says who signed in, or with what.
	held := store.held()
	if len(held) != 1 {
		t.Fatalf("store holds %d records, want 1", len(held))
	}
	for name, record := range held {
		for _, secret := range []string{sid, "r3fresh", "me@example.com"} {
			if name == secret || bytes.Contains(record, []byte(secret)) {
				t.Fatalf("the store holds %q in the clear", secret)
			}
		}
	}

	// A restart: the cookie brings the session back, with its expiry.
	restarted := keptSessions(t, store, idp, testKey)
	c, err := restarted.Caller(ctx, sid)
	if err != nil {
		t.Fatal(err)
	}
	if tok, _ := c.Credential.BearerToken(ctx); c.ID != sid || tok != "restored with r3fresh" {
		t.Fatalf("caller %q with token %q", c.ID, tok)
	}
	restarted.now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	if _, err := restarted.Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("kept past its expiry: %v", err)
	}

	// No other cookie opens it, nor does another key.
	if _, err := keptSessions(t, store, idp, testKey).Caller(ctx, randomID()); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("another cookie: %v", err)
	}
	sid = signIn(t, keptSessions(t, store, idp, testKey))
	if _, err := keptSessions(t, store, idp, bytes.Repeat([]byte("x"), MinSessionKey)).Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("another key: %v", err)
	}
}

func TestSessionsKeptEnd(t *testing.T) {
	ctx := context.Background()
	store := &fakeStore{records: map[string][]byte{}}
	idp := &fakeIdP{refresh: "r"}

	// Signed out: gone from the store, so a restart doesn't bring it back.
	s := keptSessions(t, store, idp, testKey)
	sid := signIn(t, s)
	s.Logout(sid)
	s.flush()
	if len(store.held()) != 0 {
		t.Fatal("signed out, still in the store")
	}
	if _, err := keptSessions(t, store, idp, testKey).Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("signed out, restored: %v", err)
	}

	// Signed out after a restart, before any request restored it.
	sid = signIn(t, keptSessions(t, store, idp, testKey))
	s = keptSessions(t, store, idp, testKey)
	s.Logout(sid)
	s.flush()
	if len(store.held()) != 0 {
		t.Fatal("signed out after a restart, still in the store")
	}

	// No longer admitted (its domain was removed while it was away).
	sid = signIn(t, keptSessions(t, store, idp, testKey))
	s = keptSessions(t, store, &fakeIdP{refuse: "example.com"}, testKey)
	if _, err := s.Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("refused domain restored: %v", err)
	}
	s.flush()
	if len(store.held()) != 0 {
		t.Fatal("refused, still in the store")
	}

	// Expired without its browser coming back: swept, with what isn't a record.
	signIn(t, keptSessions(t, store, idp, testKey))
	store.set("junk", []byte("?"))
	s = keptSessions(t, store, idp, testKey)
	s.sweep(ctx)
	if len(store.held()) != 1 {
		t.Fatalf("swept a live session, or kept junk: %d records", len(store.held()))
	}
	s.now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	s.sweep(ctx)
	if len(store.held()) != 0 {
		t.Fatal("expired, still in the store")
	}
}

// A record is its session's alone: one moved to another name, or given a
// later expiry, doesn't open.
func TestSessionsKeptTampered(t *testing.T) {
	ctx := context.Background()
	store := &fakeStore{records: map[string][]byte{}}
	idp := &fakeIdP{refresh: "r"}
	s := keptSessions(t, store, idp, testKey)
	victim := signIn(t, s)
	victimName, _, _ := s.sealer(victim)
	record := store.held()[victimName]

	attacker := randomID()
	attackerName, _, _ := s.sealer(attacker)
	store.set(attackerName, record)
	if _, err := keptSessions(t, store, idp, testKey).Caller(ctx, attacker); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("a record under another name opened: %v", err)
	}

	later := bytes.Clone(record)
	later[recordHeader-1]++
	store.set(victimName, later)
	if _, err := keptSessions(t, store, idp, testKey).Caller(ctx, victim); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("a record with another expiry opened: %v", err)
	}
}

// The store refusing a write never costs a sign-in or loses a sign-out:
// memory serves meanwhile, and the store gets it once it takes writes again.
func TestSessionsKeptWhileStoreFails(t *testing.T) {
	ctx := context.Background()
	store := &fakeStore{records: map[string][]byte{}}
	idp := &fakeIdP{refresh: "r"}
	s := keptSessions(t, store, idp, testKey)

	store.fail(errors.New("conflict"))
	sid := signIn(t, s)
	if _, err := s.Caller(ctx, sid); err != nil {
		t.Fatalf("signed in while the store fails: %v", err)
	}
	if len(store.held()) != 0 {
		t.Fatal("the failing store took the record")
	}
	store.fail(nil)
	s.sweep(ctx)
	if len(store.held()) != 1 {
		t.Fatal("not written once the store was back")
	}

	// Signed out while it fails: not restored here, and removed once it is back.
	store.fail(errors.New("conflict"))
	s.Logout(sid)
	s.flush()
	store.fail(nil)
	if _, err := s.Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("signed out, restored from a store that hadn't heard: %v", err)
	}
	s.sweep(ctx)
	if len(store.held()) != 0 {
		t.Fatal("signed out, still in the store once it was back")
	}

	// A store that can't be read is no reason to sign in again: 503.
	other := signIn(t, s)
	store.fail(errors.New("unreachable"))
	if _, err := keptSessions(t, store, idp, testKey).Caller(ctx, other); domain.StatusOf(err) != 503 {
		t.Fatalf("unreadable store: %v", err)
	}
}

func TestSessionsKeepNeedsAKey(t *testing.T) {
	if err := NewSessions(&fakeIdP{}, time.Hour, nil).Keep(&fakeStore{}, []byte("short"), slog.Default()); err == nil {
		t.Fatal("a short key was taken")
	}
	// No refresh token: the session works, and is not kept.
	store := &fakeStore{records: map[string][]byte{}}
	s := keptSessions(t, store, &fakeIdP{}, testKey)
	if _, err := s.Caller(context.Background(), signIn(t, s)); err != nil || len(store.held()) != 0 {
		t.Fatalf("no refresh token: %v, %d records", err, len(store.held()))
	}
}
