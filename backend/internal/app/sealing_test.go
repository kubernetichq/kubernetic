package app

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"math/big"
	"testing"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func certPEM(t *testing.T, public, private any) string {
	t.Helper()
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1)}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, public, private)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func sealingService(ns, name, port string, labels map[string]any) domain.Object {
	return domain.Object{
		"metadata": map[string]any{"namespace": ns, "name": name, "labels": labels},
		"spec":     map[string]any{"ports": []any{map[string]any{"name": port, "port": float64(8080)}}},
	}
}

func TestSealingControllers(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	cert := certPEM(t, &key.PublicKey, key)
	ec, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	private := string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))
	chart := func(extra ...string) map[string]any {
		l := map[string]any{"app.kubernetes.io/name": "sealed-secrets"}
		if len(extra) > 0 {
			l["app.kubernetes.io/component"] = extra[0]
		}
		return l
	}
	c := &proxyCluster{
		services: []domain.Object{
			sealingService("a", "mine", "http", chart()),
			sealingService("a", "mine-metrics", "metrics", chart("metrics")),
			sealingService("b", "ec", "http", chart()),
			sealingService("c", "leaky", "http", chart()),
			sealingService("d", "locked", "http", chart()),
			sealingService("kube-system", "sealed-secrets-controller", "", nil),
			sealingService("x", "web", "http", nil),
		},
		replies: map[string]any{
			"mine/v1/cert.pem":                      cert,
			"ec/v1/cert.pem":                        certPEM(t, &ec.PublicKey, ec),
			"leaky/v1/cert.pem":                     private,
			"locked/v1/cert.pem":                    domain.Forbidden("services is forbidden"),
			"sealed-secrets-controller/v1/cert.pem": cert + cert,
		},
	}
	svc := NewService(oneClusterFleet{c}, 0, nil)
	got, err := svc.SealingControllers(context.Background(), "hub")
	if err != nil {
		t.Fatal(err)
	}
	const notOne = "it answers, but not with a Sealed Secrets certificate"
	want := []domain.SealingController{
		{Service: domain.ServiceRef{Namespace: "kube-system", Name: "sealed-secrets-controller", Port: "8080", Scheme: "http"}, Certificate: cert},
		{Service: domain.ServiceRef{Namespace: "a", Name: "mine", Port: "http", Scheme: "http"}, Certificate: cert},
		{Service: domain.ServiceRef{Namespace: "b", Name: "ec", Port: "http", Scheme: "http"}, Message: notOne},
		{Service: domain.ServiceRef{Namespace: "c", Name: "leaky", Port: "http", Scheme: "http"}, Message: notOne},
		{Service: domain.ServiceRef{Namespace: "d", Name: "locked", Port: "http", Scheme: "http"}, Message: "you may not reach it through the API server: that takes get on services/proxy in d"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d: got %+v, want %+v", i, got[i], want[i])
		}
	}

	// Who may not list Services: where it usually is, as its RBAC lets everyone get it.
	c.listErr = domain.Forbidden("services is forbidden")
	c.objects = map[string]any{
		"services/kube-system/sealed-secrets-controller": c.services[5],
		"services/kube-system/sealed-secrets":            domain.Forbidden("services is forbidden"),
	}
	got, err = svc.SealingControllers(context.Background(), "hub")
	if err != nil || len(got) != 1 || got[0] != want[0] {
		t.Errorf("unlistable Services: got %+v, %v; want %+v", got, err, want[0])
	}

	c.listErr = domain.Unavailable("no answer")
	if _, err := svc.SealingControllers(context.Background(), "hub"); domain.StatusOf(err) != 503 {
		t.Errorf("an unreachable cluster: got %v, want the 503", err)
	}
}
