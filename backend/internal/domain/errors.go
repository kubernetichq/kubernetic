package domain

import (
	"errors"
	"fmt"
)

// Error is a failed request, in Kubernetes' own terms: the IDP relays what the
// target cluster answered, so its status codes and reasons are the domain's.
type Error struct {
	Status  int
	Reason  string
	Message string
	// Cluster is the cluster to sign in to again, on a LoginRequired error.
	Cluster string
}

func (e *Error) Error() string { return e.Message }

func newError(status int, reason, format string, args ...any) *Error {
	return &Error{Status: status, Reason: reason, Message: fmt.Sprintf(format, args...)}
}

func BadRequest(format string, args ...any) *Error {
	return newError(400, "BadRequest", format, args...)
}

func Unauthorized(format string, args ...any) *Error {
	return newError(401, "Unauthorized", format, args...)
}

// Unauthenticated is a request without a session on the IDP itself (oidc
// mode): signing in to the IDP fixes it. Unlike a cluster's Unauthorized,
// which signing in again won't.
func Unauthenticated(format string, args ...any) *Error {
	return newError(401, "Unauthenticated", format, args...)
}

func Forbidden(format string, args ...any) *Error {
	return newError(403, "Forbidden", format, args...)
}

func NotFound(format string, args ...any) *Error {
	return newError(404, "NotFound", format, args...)
}

func MethodNotAllowed(format string, args ...any) *Error {
	return newError(405, "MethodNotAllowed", format, args...)
}

func Expired(format string, args ...any) *Error {
	return newError(410, "Expired", format, args...)
}

func Invalid(format string, args ...any) *Error {
	return newError(422, "Invalid", format, args...)
}

// LoginRequired is a cluster the caller's login has expired for: signing in
// again (POST /api/clusters/{cluster}/login) fixes it.
func LoginRequired(cluster, format string, args ...any) *Error {
	e := newError(401, "LoginRequired", format, args...)
	e.Cluster = cluster
	return e
}

// ClusterLimitExceeded is a cluster registered past what the installation
// may reach: its free allowance, or a license's. A 403, as Kubernetes refuses
// past a quota, so a fan-out skips the cluster as one the caller can't read.
func ClusterLimitExceeded(format string, args ...any) *Error {
	return newError(403, ReasonClusterLimitExceeded, format, args...)
}

// ReasonClusterLimitExceeded is ClusterLimitExceeded's reason.
const ReasonClusterLimitExceeded = "ClusterLimitExceeded"

func Unavailable(format string, args ...any) *Error {
	return newError(503, "ServiceUnavailable", format, args...)
}

// AsError returns err as an *Error, treating anything unrecognised as a 500.
func AsError(err error) *Error {
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return newError(500, "InternalError", "%s", err.Error())
}

// StatusOf is the status code of err: 0 for no error, 500 when it has none.
func StatusOf(err error) int {
	if err == nil {
		return 0
	}
	return AsError(err).Status
}

// AlreadyExists is a create of an object that is already there.
func AlreadyExists(format string, args ...any) *Error {
	return newError(409, "AlreadyExists", format, args...)
}

// Conflict is an update of an object that changed since it was read.
func Conflict(format string, args ...any) *Error {
	return newError(409, "Conflict", format, args...)
}
