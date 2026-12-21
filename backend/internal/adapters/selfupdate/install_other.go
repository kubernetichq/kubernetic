//go:build !darwin

package selfupdate

import (
	"context"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// Installer is macOS' alone so far.
type Installer struct{}

func New() (*Installer, error) { return nil, ErrUnsupported }

func (*Installer) Install(context.Context, string, domain.Download, func(int, bool)) error {
	return ErrUnsupported
}

func (*Installer) Relaunch() error { return ErrUnsupported }

// ShipIt is for macOS, the one 4.x updates itself on through it.
func ShipIt([]string) error { return ErrUnsupported }
