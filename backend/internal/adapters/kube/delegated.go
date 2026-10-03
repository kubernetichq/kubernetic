package kube

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"

	authzv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Delegated is what an aggregated API server asks its cluster, as its own
// ServiceAccount: who the Kubernetes API server is (the front proxy it
// forwards requests through), and whether the user it names may do what they
// ask. It needs the `system:auth-delegator` ClusterRole and the
// `extension-apiserver-authentication-reader` Role in kube-system.
type Delegated struct {
	typed kubernetes.Interface
}

var _ app.AccessReviewer = (*Delegated)(nil)

func NewDelegated(cfg *rest.Config) (*Delegated, error) {
	typed, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, err
	}
	return &Delegated{typed: typed}, nil
}

// FrontProxy is how the Kubernetes API server identifies itself and the user
// it forwards a request for.
type FrontProxy struct {
	// CAs signed the client certificate the API server presents.
	CAs *x509.CertPool
	// AllowedNames are the common names that certificate may carry; none: any.
	AllowedNames []string
	// UserHeaders and GroupHeaders name the user, once the certificate is verified.
	UserHeaders  []string
	GroupHeaders []string
	// ExtraPrefixes start the headers carrying the rest of the user's identity.
	ExtraPrefixes []string
}

// FrontProxy reads kube-system/extension-apiserver-authentication, which the
// API server publishes for aggregated API servers.
func (d *Delegated) FrontProxy(ctx context.Context) (FrontProxy, error) {
	cm, err := d.typed.CoreV1().ConfigMaps("kube-system").Get(ctx, "extension-apiserver-authentication", metav1.GetOptions{})
	if err != nil {
		return FrontProxy{}, fmt.Errorf("read kube-system/extension-apiserver-authentication: %w", err)
	}
	fp := FrontProxy{CAs: x509.NewCertPool()}
	if !fp.CAs.AppendCertsFromPEM([]byte(cm.Data["requestheader-client-ca-file"])) {
		return FrontProxy{}, errors.New("kube-system/extension-apiserver-authentication: no requestheader-client-ca-file: the API server has no front proxy set up")
	}
	for key, into := range map[string]*[]string{
		"requestheader-allowed-names":        &fp.AllowedNames,
		"requestheader-username-headers":     &fp.UserHeaders,
		"requestheader-group-headers":        &fp.GroupHeaders,
		"requestheader-extra-headers-prefix": &fp.ExtraPrefixes,
	} {
		if raw := cm.Data[key]; raw != "" {
			if err := json.Unmarshal([]byte(raw), into); err != nil {
				return FrontProxy{}, fmt.Errorf("kube-system/extension-apiserver-authentication: %s: %w", key, err)
			}
		}
	}
	if len(fp.UserHeaders) == 0 {
		return FrontProxy{}, errors.New("kube-system/extension-apiserver-authentication: no requestheader-username-headers")
	}
	return fp, nil
}

// Allowed implements app.AccessReviewer with a SubjectAccessReview. The whole
// identity goes in it, extra included: an authorizer that knows the user by
// more than their name (GKE's IAM) denies them without it.
func (d *Delegated) Allowed(ctx context.Context, user domain.ForwardedUser, verb string, ref domain.ObjectRef) (bool, error) {
	extra := make(map[string]authzv1.ExtraValue, len(user.Extra))
	for k, v := range user.Extra {
		extra[k] = v
	}
	r, err := d.typed.AuthorizationV1().SubjectAccessReviews().Create(ctx, &authzv1.SubjectAccessReview{
		Spec: authzv1.SubjectAccessReviewSpec{
			User:   user.Username,
			Groups: user.Groups,
			Extra:  extra,
			ResourceAttributes: &authzv1.ResourceAttributes{
				Namespace: ref.Namespace, Verb: verb, Group: ref.Group, Version: ref.Version, Resource: ref.Resource, Name: ref.Name,
			},
		},
	}, metav1.CreateOptions{})
	if err != nil {
		return false, err
	}
	return r.Status.Allowed && !r.Status.Denied, nil
}
