package kube

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/client-go/kubernetes"
	typedcorev1 "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/util/retry"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
)

// namespaceFile is where a pod reads the namespace it runs in.
const namespaceFile = "/var/run/secrets/kubernetes.io/serviceaccount/namespace"

// InClusterNamespace is the namespace the pod runs in.
func InClusterNamespace() (string, error) {
	raw, err := os.ReadFile(namespaceFile)
	if err != nil {
		return "", fmt.Errorf("the pod's namespace: %w", err)
	}
	return strings.TrimSpace(string(raw)), nil
}

// conflictBackoff is how an update the Secret refused, because it changed
// since it was read, is tried again on what it holds now: six times over
// some three seconds. Past that the caller keeps what it meant to write.
var conflictBackoff = wait.Backoff{Duration: 100 * time.Millisecond, Factor: 2, Jitter: 0.2, Steps: 6}

// rereadAfter is how old the Secret as last read may be before a record
// missing from it is looked for again: a pod being replaced may have
// written since. It bounds the reads that requests with a cookie nobody
// issued can cause.
const rereadAfter = time.Second

// SecretSessions keeps sessions through a restart in one Secret of the
// pod's namespace, a record a key, as the portal's ServiceAccount: the one
// thing it may touch outside portal.kubernetic.com. The Secret must exist,
// so RBAC can name it (get and update on that resourceName, and no other
// Secret); it is the portal's alone, and holds a megabyte, some thousand
// sessions. Every update is conditional on the resourceVersion read.
type SecretSessions struct {
	secrets typedcorev1.SecretInterface
	name    string
	now     func() time.Time

	// mu is held through a read or write of the Secret: one at a time.
	mu sync.Mutex
	// last is the Secret as last read or written, nil to read it again.
	last *corev1.Secret
	read time.Time
}

var _ app.SessionStore = (*SecretSessions)(nil)

// NewSecretSessions reads Secret name of namespace with inCluster's
// credentials, and fails if it can't.
func NewSecretSessions(ctx context.Context, inCluster *rest.Config, namespace, name string) (*SecretSessions, error) {
	client, err := kubernetes.NewForConfig(inCluster)
	if err != nil {
		return nil, err
	}
	return newSecretSessions(ctx, client.CoreV1().Secrets(namespace), namespace, name)
}

func newSecretSessions(ctx context.Context, secrets typedcorev1.SecretInterface, namespace, name string) (*SecretSessions, error) {
	s := &SecretSessions{secrets: secrets, name: name, now: time.Now}
	if err := s.reread(ctx); err != nil {
		return nil, fmt.Errorf("session store: Secret %s/%s must exist, and the portal's ServiceAccount be allowed to get and update it: %w", namespace, name, err)
	}
	return s, nil
}

// reread reads the Secret. s.mu must be held, or s not shared yet.
func (s *SecretSessions) reread(ctx context.Context) error {
	secret, err := s.secrets.Get(ctx, s.name, metav1.GetOptions{})
	if err != nil {
		return err
	}
	s.last, s.read = secret, s.now()
	return nil
}

// current is the Secret no older than maxAge. s.mu must be held.
func (s *SecretSessions) current(ctx context.Context, maxAge time.Duration) error {
	if s.last != nil && s.now().Sub(s.read) < maxAge {
		return nil
	}
	return s.reread(ctx)
}

func (s *SecretSessions) Get(ctx context.Context, name string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.last != nil {
		if record, ok := s.last.Data[name]; ok {
			return record, nil
		}
	}
	if err := s.current(ctx, rereadAfter); err != nil {
		return nil, err
	}
	return s.last.Data[name], nil
}

func (s *SecretSessions) List(ctx context.Context) (map[string][]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.reread(ctx); err != nil {
		return nil, err
	}
	records := make(map[string][]byte, len(s.last.Data))
	for name, record := range s.last.Data {
		records[name] = record
	}
	return records, nil
}

// Apply updates the Secret in one request. On a conflict it reads the
// Secret again, makes the change on that and retries, backing off; an error
// that outlasts the retries, or any other, leaves the Secret as it was.
func (s *SecretSessions) Apply(ctx context.Context, put map[string][]byte, remove []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return retry.RetryOnConflict(conflictBackoff, func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		// A record to remove that the copy here doesn't have may have been
		// written since: never take the copy's word that it is gone.
		maxAge := rereadAfter
		for _, name := range remove {
			if s.last == nil || s.last.Data[name] == nil {
				maxAge = 0
			}
		}
		if err := s.current(ctx, maxAge); err != nil {
			return err
		}
		next := s.last.DeepCopy()
		if next.Data == nil {
			next.Data = map[string][]byte{}
		}
		changed := false
		for name, record := range put {
			if string(next.Data[name]) != string(record) {
				next.Data[name], changed = record, true
			}
		}
		for _, name := range remove {
			if _, ok := next.Data[name]; ok {
				delete(next.Data, name)
				changed = true
			}
		}
		if !changed {
			return nil
		}
		// Carries the resourceVersion read: refused if the Secret moved on.
		updated, err := s.secrets.Update(ctx, next, metav1.UpdateOptions{})
		if err != nil {
			s.last = nil
			return err
		}
		s.last, s.read = updated, s.now()
		return nil
	})
}
