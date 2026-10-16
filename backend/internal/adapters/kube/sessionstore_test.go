package kube

import (
	"context"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

const sessionsSecret = "portal-sessions"

// sessionsCluster is a namespace holding the Secret, and the store on it.
func sessionsCluster(t *testing.T) (*fake.Clientset, *SecretSessions) {
	t.Helper()
	client := fake.NewClientset(&corev1.Secret{ObjectMeta: metav1.ObjectMeta{Namespace: "portal", Name: sessionsSecret}})
	s, err := newSecretSessions(context.Background(), client.CoreV1().Secrets("portal"), "portal", sessionsSecret)
	if err != nil {
		t.Fatal(err)
	}
	return client, s
}

// count is how many requests of verb the Secret got.
func count(client *fake.Clientset, verb string) int {
	n := 0
	for _, a := range client.Actions() {
		if a.Matches(verb, "secrets") {
			n++
		}
	}
	return n
}

// conflicts refuses the next n updates, as the API server does one made on
// a resourceVersion that is no longer the Secret's. Before each it calls
// meanwhile, the write that got there first.
func conflicts(client *fake.Clientset, n int, meanwhile func()) {
	client.PrependReactor("update", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		if n == 0 {
			return false, nil, nil
		}
		n--
		if meanwhile != nil {
			meanwhile()
		}
		return true, nil, apierrors.NewConflict(corev1.Resource("secrets"), sessionsSecret, nil)
	})
}

func TestSecretSessionsNeedTheSecret(t *testing.T) {
	client := fake.NewClientset()
	if _, err := newSecretSessions(context.Background(), client.CoreV1().Secrets("portal"), "portal", sessionsSecret); err == nil {
		t.Fatal("no Secret, no error")
	}
	if count(client, "create") != 0 {
		t.Fatal("created the Secret: RBAC names it, so it can't")
	}
}

func TestSecretSessions(t *testing.T) {
	ctx := context.Background()
	client, s := sessionsCluster(t)

	if err := s.Apply(ctx, map[string][]byte{"a": []byte("1"), "b": []byte("2")}, nil); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Get(ctx, "a"); err != nil || string(got) != "1" {
		t.Fatalf("a = %q, %v", got, err)
	}
	if err := s.Apply(ctx, map[string][]byte{"c": []byte("3")}, []string{"a", "never-there"}); err != nil {
		t.Fatal(err)
	}
	all, err := s.List(ctx)
	if err != nil || len(all) != 2 || string(all["b"]) != "2" || string(all["c"]) != "3" {
		t.Fatalf("holds %v, %v", all, err)
	}
	// One update a change, whatever it puts and removes; none for no change.
	if err := s.Apply(ctx, map[string][]byte{"c": []byte("3")}, nil); err != nil || count(client, "update") != 2 {
		t.Fatalf("%d updates, %v", count(client, "update"), err)
	}

	// A record it doesn't have is looked for again, but not on every request.
	gets := count(client, "get")
	for range 20 {
		if got, err := s.Get(ctx, "nobody"); err != nil || got != nil {
			t.Fatalf("nobody = %q, %v", got, err)
		}
	}
	if n := count(client, "get") - gets; n > 1 {
		t.Fatalf("%d reads for 20 misses", n)
	}
	// Written by another pod since: found once the copy here has aged.
	other, _ := client.CoreV1().Secrets("portal").Get(ctx, sessionsSecret, metav1.GetOptions{})
	other.Data["theirs"] = []byte("4")
	if _, err := client.CoreV1().Secrets("portal").Update(ctx, other, metav1.UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return time.Now().Add(2 * rereadAfter) }
	if got, err := s.Get(ctx, "theirs"); err != nil || string(got) != "4" {
		t.Fatalf("theirs = %q, %v", got, err)
	}
}

func TestSecretSessionsRetryConflicts(t *testing.T) {
	ctx := context.Background()
	conflictBackoff = wait.Backoff{Duration: time.Millisecond, Factor: 2, Steps: 6}
	client, s := sessionsCluster(t)
	if err := s.Apply(ctx, map[string][]byte{"mine": []byte("1"), "ended": []byte("2")}, nil); err != nil {
		t.Fatal(err)
	}

	// Another writer gets there first, twice: the change is made again on
	// what the Secret holds then, losing none of theirs.
	secrets := client.Tracker()
	theirs := 0
	conflicts(client, 2, func() {
		obj, _ := secrets.Get(corev1.SchemeGroupVersion.WithResource("secrets"), "portal", sessionsSecret)
		secret := obj.(*corev1.Secret).DeepCopy()
		theirs++
		secret.Data[string(rune('x'+theirs))] = []byte("theirs")
		if err := secrets.Update(corev1.SchemeGroupVersion.WithResource("secrets"), secret, "portal"); err != nil {
			t.Error(err)
		}
	})
	if err := s.Apply(ctx, map[string][]byte{"new": []byte("3")}, []string{"ended"}); err != nil {
		t.Fatal(err)
	}
	all, err := s.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"mine", "new", "y", "z"} {
		if all[name] == nil {
			t.Errorf("%q lost in the retry: holds %v", name, all)
		}
	}
	if all["ended"] != nil {
		t.Error("the removal was lost in the retry")
	}

	// Conflicts that outlast the backoff: the error is the caller's, to keep
	// what it meant to write and offer it again. Nothing was written.
	conflicts(client, 100, nil)
	err = s.Apply(ctx, map[string][]byte{"late": []byte("4")}, nil)
	if !apierrors.IsConflict(err) {
		t.Fatalf("want the conflict, got %v", err)
	}
	if got, _ := s.Get(ctx, "late"); got != nil {
		t.Fatal("written despite the conflicts")
	}
}
