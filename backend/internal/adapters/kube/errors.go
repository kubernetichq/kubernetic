package kube

import (
	"context"
	"errors"
	"net/http"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// toDomain carries the cluster's answer over as is; anything that isn't one,
// such as a refused connection, means the cluster could not be reached.
func (c *Cluster) toDomain(err error) error {
	if err == nil {
		return nil
	}
	// Ours already, from the transport: the caller's sign-in no longer valid.
	var de *domain.Error
	if errors.As(err, &de) {
		return de
	}
	var status apierrors.APIStatus
	if errors.As(err, &status) {
		st := status.Status()
		code := int(st.Code)
		if code == 0 {
			code = http.StatusInternalServerError
		}
		// A token OpenShift's OAuth server handed out has expired: signing
		// in through the browser renews it (see webLogin).
		if code == http.StatusUnauthorized && c.openShiftOAuth(context.Background()) != nil {
			return domain.LoginRequired(c.name, "your login to cluster %s has expired: %s", c.name, st.Message)
		}
		reason := string(st.Reason)
		if reason == "" {
			reason = http.StatusText(code)
		}
		return &domain.Error{Status: code, Reason: reason, Message: st.Message + " in cluster " + c.name}
	}
	// client-go's credential plugin failed to hand out a token, as when the
	// login it renews has expired. Its errors are only strings.
	if msg := err.Error(); strings.Contains(msg, "getting credentials: exec: ") && strings.Contains(msg, "failed with exit code") {
		return domain.LoginRequired(c.name, "your login to cluster %s has expired: %v", c.name, err)
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return domain.Unavailable("cluster %s did not answer: %v", c.name, err)
	}
	return domain.Unavailable("cluster %s is unreachable: %v", c.name, err)
}
