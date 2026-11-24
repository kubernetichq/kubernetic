package kube

import (
	"maps"
	"os"
	"path"
	"slices"
	"strings"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/wsl"
)

// kubeconfigLoader reads the kubeconfig: Windows' own as kubectl would, then
// a WSL distro's, merged as $KUBECONFIG merges files (the first to name a
// context, cluster or user wins). Elsewhere it is client-go's loading alone.
type kubeconfigLoader struct {
	rules *clientcmd.ClientConfigLoadingRules
	// wsl is the distro whose kubeconfig is read too; nil: none.
	wsl *wsl.Distro
}

func (l kubeconfigLoader) Load() (*clientcmdapi.Config, error) {
	if l.wsl == nil {
		return l.rules.Load()
	}
	files := l.wsl.KubeconfigFiles()
	merged := clientcmdapi.NewConfig()
	// A kubeconfig.path in the distro is the one file read.
	if explicit := l.rules.ExplicitPath; explicit != "" {
		if _, in := l.wsl.LinuxPath(explicit); in {
			files = []string{explicit}
		} else {
			files = nil
		}
	}
	if files == nil || l.rules.ExplicitPath == "" {
		raw, err := l.rules.Load()
		if err != nil {
			return nil, err
		}
		merged = raw
	}
	for _, file := range files {
		raw, err := clientcmd.LoadFromFile(file)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		l.resolvePaths(raw, file)
		mergeFirstWins(merged, raw)
	}
	return merged, nil
}

// resolvePaths makes the files a kubeconfig read from WSL names (Linux paths,
// absolute or relative to it) paths Windows opens. A credential plugin's
// command stays a Linux one: it runs in WSL (see execInWSL).
func (l kubeconfigLoader) resolvePaths(raw *clientcmdapi.Config, file string) {
	dir, _ := l.wsl.LinuxPath(file)
	dir = path.Dir(dir)
	toWindows := func(p *string) {
		if *p == "" {
			return
		}
		if !path.IsAbs(*p) {
			*p = path.Join(dir, *p)
		}
		*p = l.wsl.WindowsPath(*p)
	}
	for _, c := range raw.Clusters {
		toWindows(&c.CertificateAuthority)
	}
	for _, u := range raw.AuthInfos {
		toWindows(&u.ClientCertificate)
		toWindows(&u.ClientKey)
		toWindows(&u.TokenFile)
		if u.Exec != nil && strings.Contains(u.Exec.Command, "/") && !path.IsAbs(u.Exec.Command) {
			u.Exec.Command = path.Join(dir, u.Exec.Command)
		}
	}
}

// mergeFirstWins adds to dst what src names that dst doesn't, as client-go
// merges the files of $KUBECONFIG.
func mergeFirstWins(dst, src *clientcmdapi.Config) {
	for k, v := range src.Clusters {
		if _, ok := dst.Clusters[k]; !ok {
			dst.Clusters[k] = v
		}
	}
	for k, v := range src.AuthInfos {
		if _, ok := dst.AuthInfos[k]; !ok {
			dst.AuthInfos[k] = v
		}
	}
	for k, v := range src.Contexts {
		if _, ok := dst.Contexts[k]; !ok {
			dst.Contexts[k] = v
		}
	}
	if dst.CurrentContext == "" {
		dst.CurrentContext = src.CurrentContext
	}
}

// fromWSL is the distro user was read from, if any.
func (l kubeconfigLoader) fromWSL(user *clientcmdapi.AuthInfo) *wsl.Distro {
	if l.wsl == nil || user == nil {
		return nil
	}
	if _, in := l.wsl.LinuxPath(user.LocationOfOrigin); !in {
		return nil
	}
	return l.wsl
}

// forClient is raw as a client reaches context name through it: a user read
// from WSL runs its credential plugin there.
func (l kubeconfigLoader) forClient(raw clientcmdapi.Config, name string) clientcmdapi.Config {
	kctx, ok := raw.Contexts[name]
	if !ok {
		return raw
	}
	user := raw.AuthInfos[kctx.AuthInfo]
	d := l.fromWSL(user)
	if d == nil || user.Exec == nil {
		return raw
	}
	user = user.DeepCopy()
	user.Exec = execInWSL(d, user.Exec)
	raw.AuthInfos = maps.Clone(raw.AuthInfos)
	raw.AuthInfos[kctx.AuthInfo] = user
	return raw
}

// execInWSL runs a credential plugin in d. What client-go hands it in its
// environment (its env, and the cluster's KUBERNETES_EXEC_INFO) reaches the
// distro through WSLENV.
func execInWSL(d *wsl.Distro, e *clientcmdapi.ExecConfig) *clientcmdapi.ExecConfig {
	out := e.DeepCopy()
	out.Command, out.Args = d.Exec(e.Command, e.Args)
	names := []string{"KUBERNETES_EXEC_INFO"}
	for _, v := range e.Env {
		names = append(names, v.Name)
	}
	if prior := os.Getenv("WSLENV"); prior != "" {
		names = append([]string{prior}, names...)
	}
	out.Env = append(slices.Clone(e.Env), clientcmdapi.ExecEnvVar{Name: "WSLENV", Value: strings.Join(names, ":")})
	return out
}
