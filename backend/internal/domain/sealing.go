package domain

import (
	"cmp"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"slices"
	"strconv"
)

// SealingController is a Sealed Secrets controller found on a cluster, and
// the certificate it gives out for sealing: public, as the key it is of
// encrypts only what the controller alone can open.
type SealingController struct {
	Service ServiceRef
	// Certificate is the newest it seals with, in PEM.
	Certificate string
	// Message says why there is no certificate.
	Message string
}

// Names Sealed Secrets' Service goes by, where it isn't labelled: its own
// manifest's, which is also what `kubeseal` looks for.
const sealingService = "sealed-secrets-controller"

// UsualSealingServices is where Sealed Secrets is when nobody said otherwise:
// for who may not list Services. Its chart and its manifest let every signed-in
// user get that one Service, and reach it through the API server.
var UsualSealingServices = []ServiceRef{
	{Namespace: "kube-system", Name: sealingService},
	{Namespace: "kube-system", Name: "sealed-secrets"},
	{Namespace: "sealed-secrets", Name: sealingService},
	{Namespace: "sealed-secrets", Name: "sealed-secrets"},
}

// SealingServices picks, from a cluster's Services, those of a Sealed Secrets
// controller, by its chart's name label or its manifest's name, `kubeseal`'s
// own default first. The one the chart adds for its metrics isn't one.
func SealingServices(services []Object) []ServiceRef {
	var out []ServiceRef
	for _, svc := range services {
		labels := svc.Labels()
		if svc.Name() != sealingService && labels["app.kubernetes.io/name"] != "sealed-secrets" {
			continue
		}
		if labels["app.kubernetes.io/component"] == "metrics" {
			continue
		}
		if ref, ok := SealingServiceOf(svc); ok {
			out = append(out, ref)
		}
	}
	usual := func(r ServiceRef) int {
		if r.Namespace == UsualSealingServices[0].Namespace && r.Name == UsualSealingServices[0].Name {
			return 0
		}
		return 1
	}
	slices.SortStableFunc(out, func(a, b ServiceRef) int {
		return cmp.Or(cmp.Compare(usual(a), usual(b)), cmp.Compare(a.Namespace, b.Namespace), cmp.Compare(a.Name, b.Name))
	})
	return out
}

// SealingServiceOf refers to a controller's Service by its first port, as
// `kubeseal` does: the RBAC its installs come with allows that name alone.
func SealingServiceOf(svc Object) (ServiceRef, bool) {
	ports, _ := svc.Lookup("spec", "ports").([]any)
	if len(ports) == 0 {
		return ServiceRef{}, false
	}
	port, _ := ports[0].(map[string]any)
	name, _ := port["name"].(string)
	if name == "" {
		n, ok := number(port["port"])
		if !ok {
			return ServiceRef{}, false
		}
		name = strconv.Itoa(n)
	}
	return ServiceRef{Namespace: svc.Namespace(), Name: svc.Name(), Port: name, Scheme: "http"}, true
}

// SealingCertificate is the first certificate in what a controller answered,
// alone, in PEM: "" when it isn't one of an RSA key, the only kind Sealed
// Secrets has.
func SealingCertificate(answer []byte) string {
	block, _ := pem.Decode(answer)
	if block == nil || block.Type != "CERTIFICATE" {
		return ""
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return ""
	}
	if _, ok := cert.PublicKey.(*rsa.PublicKey); !ok {
		return ""
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Raw}))
}
