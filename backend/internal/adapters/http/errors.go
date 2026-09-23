package http

import (
	"errors"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// APIError is every error the API returns: the cluster's status, its reason
// (`NotFound`, `Forbidden`, `Conflict`, …) and message, as Kubernetes has them.
type APIError struct {
	Status  int    `json:"status"`
	Reason  string `json:"reason"`
	Message string `json:"message"`
	// Cluster is the cluster to sign in to again, on a LoginRequired error.
	Cluster string `json:"cluster,omitempty"`
}

func (e *APIError) Error() string  { return e.Message }
func (e *APIError) GetStatus() int { return e.Status }

// newHumaError replaces Huma's problem+json errors, so that request validation
// failures read like every other error.
func newHumaError(status int, msg string, errs ...error) huma.StatusError {
	details := make([]string, 0, len(errs))
	for _, e := range errs {
		if e != nil {
			details = append(details, e.Error())
		}
	}
	if len(details) > 0 {
		msg += ": " + strings.Join(details, "; ")
	}
	reason := strings.ReplaceAll(http.StatusText(status), " ", "")
	if status == http.StatusUnprocessableEntity {
		reason = "Invalid"
	}
	return &APIError{Status: status, Reason: reason, Message: msg}
}

// toHTTP maps an error from a use case to its response, in one place.
func toHTTP(err error) error {
	if err == nil {
		return nil
	}
	var se huma.StatusError
	if errors.As(err, &se) {
		return se
	}
	e := domain.AsError(err)
	return &APIError{Status: e.Status, Reason: e.Reason, Message: e.Message, Cluster: e.Cluster}
}
