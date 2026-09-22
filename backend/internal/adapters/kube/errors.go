package kube

import (
	"context"
	"errors"
	"net/http"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// toDomain carries the cluster's answer over as is; anything that isn't one,
// such as a refused connection, means the cluster could not be reached.
func (c *Cluster) toDomain(err error) error {
	if err == nil {
		return nil
	}
	var status apierrors.APIStatus
	if errors.As(err, &status) {
		st := status.Status()
		code := int(st.Code)
		if code == 0 {
			code = http.StatusInternalServerError
		}
		reason := string(st.Reason)
		if reason == "" {
			reason = http.StatusText(code)
		}
		return &domain.Error{Status: code, Reason: reason, Message: st.Message + " in cluster " + c.name}
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return domain.Unavailable("cluster %s did not answer: %v", c.name, err)
	}
	return domain.Unavailable("cluster %s is unreachable: %v", c.name, err)
}
