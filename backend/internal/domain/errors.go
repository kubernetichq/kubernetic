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
}

func (e *Error) Error() string { return e.Message }

func newError(status int, reason, format string, args ...any) *Error {
	return &Error{Status: status, Reason: reason, Message: fmt.Sprintf(format, args...)}
}

func BadRequest(format string, args ...any) *Error {
	return newError(400, "BadRequest", format, args...)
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
