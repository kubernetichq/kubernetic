package app

import (
	"context"
	"sync"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// maxSealingControllers bounds how many Services are asked for a certificate.
const maxSealingControllers = 5

// SealingControllers finds the Sealed Secrets controllers of cluster, each
// with the certificate to seal for it, as the caller, as `kubeseal` does:
// through the service proxy, at `/v1/cert.pem`. Values are sealed in the
// browser, so neither the portal nor the cluster ever gets them in the clear.
// The request never says where a controller is: it is looked for among the
// Services, or, by who may not list them, where it usually is. The caller is
// told which one a certificate is of, and picks where there are several.
func (s *Service) SealingControllers(ctx context.Context, cluster string) ([]domain.SealingController, error) {
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	refs, err := sealingServices(ctx, c, cluster)
	if err != nil {
		return nil, err
	}
	if len(refs) > maxSealingControllers {
		refs = refs[:maxSealingControllers]
	}
	found := make([]domain.SealingController, len(refs))
	var wg sync.WaitGroup
	for i, ref := range refs {
		wg.Go(func() { found[i] = sealingController(ctx, c, ref) })
	}
	wg.Wait()
	return found, nil
}

func sealingServices(ctx context.Context, c ClusterAPI, cluster string) ([]domain.ServiceRef, error) {
	services := domain.TypeRef{Cluster: cluster, Version: "v1", Resource: "services"}
	list, err := c.List(ctx, domain.ListQuery{TypeRef: services})
	if err == nil {
		return domain.SealingServices(list.Items), nil
	}
	if domain.StatusOf(err) != 403 {
		return nil, err
	}
	var out []domain.ServiceRef
	for _, at := range domain.UsualSealingServices {
		svc, err := c.Get(ctx, domain.ObjectRef{TypeRef: services, Namespace: at.Namespace, Name: at.Name})
		switch domain.StatusOf(err) {
		case 403, 404:
			continue
		}
		if err != nil {
			return nil, err
		}
		if ref, ok := domain.SealingServiceOf(svc); ok {
			out = append(out, ref)
		}
	}
	return out, nil
}

func sealingController(ctx context.Context, c ClusterAPI, ref domain.ServiceRef) domain.SealingController {
	found := domain.SealingController{Service: ref}
	raw, err := c.ProxyGet(ctx, ref, "/v1/cert.pem", nil)
	switch {
	case domain.StatusOf(err) == 403:
		found.Message = "you may not reach it through the API server: that takes get on services/proxy in " + ref.Namespace
	case err != nil:
		found.Message = err.Error()
	default:
		if found.Certificate = domain.SealingCertificate(raw); found.Certificate == "" {
			found.Message = "it answers, but not with a Sealed Secrets certificate"
		}
	}
	return found
}
