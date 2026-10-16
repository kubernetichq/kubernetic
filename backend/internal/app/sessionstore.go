package app

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"slices"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// SessionStore keeps sessions through a restart: one opaque record a
// session, by a name that is not its ID. What it holds is useless without
// the cookie of the browser that signed in (see Sessions.Keep), so it needs
// no secrecy of its own, only to give back what it was given.
type SessionStore interface {
	// Get is the record of that name, nil when there is none.
	Get(ctx context.Context, name string) ([]byte, error)
	// List is every record, by name.
	List(ctx context.Context) (map[string][]byte, error)
	// Apply writes the records of put and removes those named in remove,
	// all of it or none. Removing one that isn't there is no error.
	Apply(ctx context.Context, put map[string][]byte, remove []string) error
}

// MinSessionKey is how short a key Keep takes: 256 bits.
const MinSessionKey = 32

// storeTimeout bounds one write to the store, its retries included.
const storeTimeout = 30 * time.Second

// Keep has sessions outlive a restart, in store. It must be called before
// the first sign-in.
//
// A session's record is sealed (AES-256-GCM) with a key derived from both
// the session ID, which only the browser's cookie holds, and key, which
// comes from a secret manager and never from the store. So the store alone
// gives nothing away, nor does it with key: a record opens only for a
// request that brings its cookie. The record's name is derived the same
// way, so it can't be turned back into a cookie either.
//
// Memory stays what serves requests. The store is written behind it: a
// record it hasn't taken yet (a conflict, an outage) is offered again every
// pass of Run, and the session works meanwhile. A session that ended is
// removed the same way, and is never read back while that is still owed.
func (s *Sessions) Keep(store SessionStore, key []byte, log *slog.Logger) error {
	if len(key) < MinSessionKey {
		return errors.New("the session key must be at least 32 bytes")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.store, s.key, s.log = store, key, log
	s.unsaved, s.unremoved = map[string][]byte{}, map[string]bool{}
	return nil
}

// kept is what a record holds of a session. The access token is left out:
// the refresh token gets another.
type kept struct {
	Identity     Identity `json:"identity"`
	RefreshToken string   `json:"refreshToken"`
}

// recordVersion starts every record; the expiry follows it, in the clear
// for sweep to read but sealed against change.
const (
	recordVersion = 1
	recordHeader  = 1 + 8
)

// sealer is the name of session id's record and the cipher that seals it.
func (s *Sessions) sealer(id string) (name string, aead cipher.AEAD, err error) {
	prk, err := hkdf.Extract(sha256.New, []byte(id), s.key)
	if err != nil {
		return "", nil, err
	}
	n, err := hkdf.Expand(sha256.New, prk, "kubernetic-portal session name", sha256.Size)
	if err != nil {
		return "", nil, err
	}
	k, err := hkdf.Expand(sha256.New, prk, "kubernetic-portal session key", 32)
	if err != nil {
		return "", nil, err
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return "", nil, err
	}
	aead, err = cipher.NewGCM(block)
	return hex.EncodeToString(n), aead, err
}

// seal is the record of a session: version, expiry, nonce, ciphertext.
func seal(name string, aead cipher.AEAD, k kept, expires time.Time) ([]byte, error) {
	plain, err := json.Marshal(k)
	if err != nil {
		return nil, err
	}
	record := make([]byte, recordHeader, recordHeader+aead.NonceSize()+len(plain)+aead.Overhead())
	record[0] = recordVersion
	binary.BigEndian.PutUint64(record[1:], uint64(expires.Unix()))
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	record = append(record, nonce...)
	// The name and the header are sealed in: a record moved to another name,
	// or given a later expiry, doesn't open.
	return aead.Seal(record, nonce, plain, append([]byte(name), record[:recordHeader]...)), nil
}

// open is what record holds, if it is name's, whole, and aead is its cipher.
func open(name string, aead cipher.AEAD, record []byte) (kept, time.Time, error) {
	expires, ok := recordExpiry(record)
	if !ok || len(record) < recordHeader+aead.NonceSize() {
		return kept{}, time.Time{}, errors.New("not a session record")
	}
	nonce, sealed := record[recordHeader:recordHeader+aead.NonceSize()], record[recordHeader+aead.NonceSize():]
	plain, err := aead.Open(nil, nonce, sealed, append([]byte(name), record[:recordHeader]...))
	if err != nil {
		return kept{}, time.Time{}, err
	}
	var k kept
	if err := json.Unmarshal(plain, &k); err != nil {
		return kept{}, time.Time{}, err
	}
	return k, expires, nil
}

// recordExpiry is when a record's session ends, read without opening it.
func recordExpiry(record []byte) (time.Time, bool) {
	if len(record) < recordHeader || record[0] != recordVersion {
		return time.Time{}, false
	}
	return time.Unix(int64(binary.BigEndian.Uint64(record[1:])), 0), true
}

// save owes the store sess's record, and offers it now. A session with no
// refresh token can't be made again, so it stays in memory only.
func (s *Sessions) save(id string, sess *session) {
	if s.store == nil {
		return
	}
	refresh := sess.cred.RefreshToken()
	if refresh == "" {
		s.log.Warn("session not kept: the IdP gave no refresh token, so it ends with this process", "user", sess.identity.Email)
		return
	}
	name, aead, err := s.sealer(id)
	var record []byte
	if err == nil {
		record, err = seal(name, aead, kept{Identity: sess.identity, RefreshToken: refresh}, sess.expires)
	}
	if err != nil {
		s.log.Error("session not kept: it ends with this process", "user", sess.identity.Email, "err", err)
		return
	}
	s.mu.Lock()
	s.unsaved[name] = record
	s.mu.Unlock()
	go s.flush()
}

// remove owes the store the removal of session id's record, and asks now.
func (s *Sessions) remove(id string) {
	if s.store == nil {
		return
	}
	name, _, err := s.sealer(id)
	if err != nil {
		return
	}
	s.mu.Lock()
	delete(s.unsaved, name)
	s.unremoved[name] = true
	s.mu.Unlock()
	go s.flush()
}

// restore reads session id back from the store, for a request that brings
// its cookie after a restart. One at a time: a page's first requests all
// come at once, and should share one credential.
func (s *Sessions) restore(ctx context.Context, id string) (*session, error) {
	if s.store == nil {
		return nil, domain.Unauthenticated("not signed in")
	}
	s.restoring.Lock()
	defer s.restoring.Unlock()
	name, aead, err := s.sealer(id)
	if err != nil {
		return nil, domain.Unauthenticated("not signed in")
	}
	s.mu.Lock()
	sess, ok := s.sessions[id]
	ended := s.unremoved[name]
	idp := s.idp
	s.mu.Unlock()
	if ok {
		return sess, nil
	}
	// Signed out, though the store may not have heard yet.
	if ended {
		return nil, domain.Unauthenticated("not signed in")
	}
	record, err := s.store.Get(ctx, name)
	if err != nil {
		return nil, domain.Unavailable("your session can't be read right now (%v): try again", err)
	}
	if record == nil {
		return nil, domain.Unauthenticated("not signed in")
	}
	k, expires, err := open(name, aead, record)
	switch {
	case err != nil:
		err = domain.Unauthenticated("not signed in")
	case s.now().After(expires):
		err = domain.Unauthenticated("your session expired: sign in again")
	case idp.Admit(k.Identity) != nil:
		// Signing in again says why not.
		err = domain.Unauthenticated("not signed in")
	}
	if err != nil {
		s.remove(id)
		return nil, err
	}
	sess = &session{identity: k.Identity, cred: idp.Restore(k.RefreshToken), expires: expires}
	s.mu.Lock()
	s.sessions[id] = sess
	s.mu.Unlock()
	return sess, nil
}

// sweep has the store drop the records of sessions that expired without
// their browser coming back, and whatever else isn't a record, then gives
// it what it is still owed.
func (s *Sessions) sweep(ctx context.Context) {
	if s.store == nil {
		return
	}
	records, err := s.store.List(ctx)
	if err != nil {
		s.failed(err)
	}
	s.mu.Lock()
	for name, record := range records {
		if expires, ok := recordExpiry(record); !ok || s.now().After(expires) {
			s.unremoved[name] = true
		}
	}
	s.mu.Unlock()
	s.flush()
}

// flush gives the store what it is owed. What it refuses stays owed.
func (s *Sessions) flush() {
	s.flushing.Lock()
	defer s.flushing.Unlock()
	s.mu.Lock()
	put, remove := maps.Clone(s.unsaved), slices.Collect(maps.Keys(s.unremoved))
	s.mu.Unlock()
	if len(put)+len(remove) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), storeTimeout)
	defer cancel()
	if err := s.store.Apply(ctx, put, remove); err != nil {
		s.failed(err)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// A session that ended meanwhile is in unremoved since: the next flush's.
	for name := range put {
		delete(s.unsaved, name)
	}
	for _, name := range remove {
		delete(s.unremoved, name)
	}
	if s.flushErr != "" {
		s.log.Info("session store is back: sessions are kept again")
		s.flushErr = ""
	}
}

// failed logs a failure of the store, once while it stays the same.
func (s *Sessions) failed(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err.Error() != s.flushErr {
		s.log.Error("session store failed: sessions stay in memory, and it is tried again", "err", err)
		s.flushErr = err.Error()
	}
}
