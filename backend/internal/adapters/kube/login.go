package kube

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"

	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// LoginCommands are the commands that renew an expired login, by the
// credential plugin (its executable's base name) a kubeconfig user runs:
// `gke-gcloud-auth-plugin` → `gcloud auth login`.
type LoginCommands map[string][]string

// loginTimeout bounds how long a login waits for you to sign in.
const loginTimeout = 5 * time.Minute

var _ app.Logins = (*KubeconfigClusters)(nil)

// Login renews your login to cluster by running the command configured for its
// context's credential plugin, such as `gcloud auth login`, which signs in
// through the browser. Nothing is reset after: client-go runs the plugin again
// on the next request, since it keeps no credentials from a failed run. One
// login runs at a time; a second waits for the first, which most likely
// renewed its login too.
func (k *KubeconfigClusters) Login(ctx context.Context, cluster string) error {
	ctxName := k.contextOf(cluster)
	k.mu.Lock()
	kctx, ok := k.raw.Contexts[ctxName]
	var user *clientcmdapi.AuthInfo
	if ok {
		user, ok = k.raw.AuthInfos[kctx.AuthInfo]
	}
	k.mu.Unlock()
	if kctx == nil {
		return domain.NotFound("cluster %s: no kubeconfig context named %q", cluster, ctxName)
	}
	if !ok || user.Exec == nil {
		return domain.Invalid("cluster %s: kubeconfig user %q has no credential plugin, so there is no login to renew", cluster, kctx.AuthInfo)
	}
	distro := k.loading.fromWSL(user)
	plugin := filepath.Base(user.Exec.Command)
	if distro != nil {
		plugin = path.Base(user.Exec.Command)
	}
	command, ok := k.logins[plugin]
	if !ok {
		return domain.Invalid("cluster %s: no login command for credential plugin %s: add one under kubeconfig.logins in application.yaml, or sign in from a terminal", cluster, plugin)
	}

	select {
	case k.loggingIn <- struct{}{}:
		defer func() { <-k.loggingIn }()
	case <-ctx.Done():
		return ctx.Err()
	}
	ctx, cancel := context.WithTimeout(ctx, loginTimeout)
	defer cancel()
	var out bytes.Buffer
	cmd := exec.CommandContext(ctx, command[0], command[1:]...)
	if distro != nil {
		// Signed in where the plugin runs: gcloud's login in WSL is the one
		// its plugin reads.
		cmd = distro.Command(ctx, command[0], command[1:]...)
	}
	// Shown in the server's log as it runs, like the plugin's own output.
	cmd.Stdout = io.MultiWriter(os.Stderr, &out)
	cmd.Stderr = cmd.Stdout
	cmd.WaitDelay = 5 * time.Second
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			err = fmt.Errorf("not signed in within %s", loginTimeout)
		} else if line := lastLine(out.String()); line != "" {
			err = fmt.Errorf("%w: %s", err, line)
		}
		return domain.Unauthorized("signing in to cluster %s with `%s` failed: %v", cluster, strings.Join(command, " "), err)
	}
	return nil
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}
