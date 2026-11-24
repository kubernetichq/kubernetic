// Package wsl reaches a Linux distro of Windows' Subsystem for Linux from the
// Windows app: its files through the `\\wsl.localhost\<distro>` share, its
// commands through `wsl.exe`. A kubeconfig kept in WSL names Linux paths and
// runs Linux credential plugins (gke-gcloud-auth-plugin, kubelogin, aws),
// which Windows can't run: the portal runs them there.
package wsl

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"
)

// ExecCommand is the portal's own command that runs a command in a distro:
// `kubernetic wsl-exec <distro> <PATH> <command> [args...]`. A credential
// plugin from WSL runs through it (see Distro.Exec), so that wsl.exe opens no
// console window over the app's.
const ExecCommand = "wsl-exec"

// ErrNotInstalled is Find's answer where there is no WSL to ask.
var ErrNotInstalled = errors.New("WSL is not installed")

// findTimeout bounds how long Find waits: starting the distro's VM takes a
// few seconds, a login shell a few more.
const findTimeout = time.Minute

// Distro is a WSL distro, as its user's login shell sees it.
type Distro struct {
	// Name is the distro's, as `wsl.exe -d` takes it: Ubuntu.
	Name string
	// Root is where Windows reaches its files: \\wsl.localhost\Ubuntu.
	Root string
	// PATH is the login shell's, which credential plugins are found through.
	PATH string
	// Kubeconfigs are the Linux paths of its kubeconfig files: $KUBECONFIG's
	// in its login shell, else ~/.kube/config.
	Kubeconfigs []string
	// helper is this executable, which runs ExecCommand.
	helper string
}

// Find asks distro (empty: the default one) for what its login shell has.
func Find(ctx context.Context, distro string) (*Distro, error) {
	wslExe, err := exec.LookPath("wsl.exe")
	if err != nil {
		return nil, ErrNotInstalled
	}
	helper, err := os.Executable()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, findTimeout)
	defer cancel()
	// The user's own shell, as a terminal would start it: PATH and
	// KUBECONFIG are often set in its rc files.
	script := `s=$(getent passwd "$(id -un)" | cut -d: -f7); exec "${s:-/bin/sh}" -l -i -c 'printf "%s\n" ` + envMarker + `; env -0' </dev/null`
	cmd := exec.CommandContext(ctx, wslExe, append(distroArgs(distro), "--exec", "sh", "-c", script)...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		if msg := message(stderr.Bytes()); msg != "" {
			err = fmt.Errorf("%w: %s", err, msg)
		}
		return nil, fmt.Errorf("asking WSL's login shell for its environment: %w", err)
	}
	env, err := parseEnv(stdout.Bytes())
	if err != nil {
		return nil, err
	}
	d, err := fromEnv(env)
	if err != nil {
		return nil, err
	}
	d.Root = rootOf(d.Name)
	d.helper = helper
	return d, nil
}

func distroArgs(distro string) []string {
	if distro == "" {
		return nil
	}
	return []string{"-d", distro}
}

// envMarker starts the environment Find reads: an interactive shell may print
// a banner of its own first.
const envMarker = "__kubernetic_wsl_env__"

func parseEnv(out []byte) (map[string]string, error) {
	i := bytes.Index(out, []byte(envMarker+"\n"))
	if i < 0 {
		return nil, errors.New("WSL's login shell printed no environment")
	}
	env := map[string]string{}
	for kv := range strings.SplitSeq(string(out[i+len(envMarker)+1:]), "\x00") {
		if k, v, ok := strings.Cut(kv, "="); ok && k != "" {
			env[k] = v
		}
	}
	return env, nil
}

func fromEnv(env map[string]string) (*Distro, error) {
	d := &Distro{Name: env["WSL_DISTRO_NAME"], PATH: env["PATH"]}
	if d.Name == "" {
		return nil, errors.New("WSL's login shell has no $WSL_DISTRO_NAME")
	}
	for p := range strings.SplitSeq(env["KUBECONFIG"], ":") {
		if path.IsAbs(p) {
			d.Kubeconfigs = append(d.Kubeconfigs, p)
		}
	}
	if len(d.Kubeconfigs) == 0 {
		home := env["HOME"]
		if !path.IsAbs(home) {
			return nil, errors.New("WSL's login shell has no $HOME")
		}
		d.Kubeconfigs = []string{path.Join(home, ".kube", "config")}
	}
	return d, nil
}

// rootOf is where Windows reaches the distro's files: \\wsl.localhost, or
// \\wsl$ where WSL is too old to serve that.
func rootOf(name string) string {
	root := `\\wsl.localhost\` + name
	if _, err := os.Stat(root); err != nil {
		if _, err := os.Stat(`\\wsl$\` + name); err == nil {
			return `\\wsl$\` + name
		}
	}
	return root
}

// message is what wsl.exe said: its own messages are UTF-16, a Linux
// command's are not.
func message(b []byte) string {
	return strings.TrimSpace(string(bytes.ReplaceAll(b, []byte{0}, nil)))
}

// ParseRoot tells which distro a Windows path is in, by its share
// (\\wsl.localhost\<distro>\… or \\wsl$\<distro>\…).
func ParseRoot(p string) (distro string, ok bool) {
	p = strings.ReplaceAll(p, "/", `\`)
	for _, share := range []string{`\\wsl.localhost\`, `\\wsl$\`} {
		if len(p) > len(share) && strings.EqualFold(p[:len(share)], share) {
			name, _, _ := strings.Cut(p[len(share):], `\`)
			return name, name != ""
		}
	}
	return "", false
}

// WindowsPath is where Windows reaches the distro's file at the absolute
// Linux path p.
func (d *Distro) WindowsPath(p string) string {
	return d.Root + filepath.FromSlash(path.Clean(p))
}

// LinuxPath is the Linux path of the distro's file at the Windows path p,
// and whether p is in the distro at all.
func (d *Distro) LinuxPath(p string) (string, bool) {
	root := filepath.Clean(d.Root)
	p = filepath.Clean(p)
	if len(p) <= len(root) || !strings.EqualFold(p[:len(root)], root) || !os.IsPathSeparator(p[len(root)]) {
		return "", false
	}
	return filepath.ToSlash(p[len(root):]), true
}

// KubeconfigFiles are the Windows paths of the distro's kubeconfig files.
func (d *Distro) KubeconfigFiles() []string {
	out := make([]string, len(d.Kubeconfigs))
	for i, p := range d.Kubeconfigs {
		out[i] = d.WindowsPath(p)
	}
	return out
}

// Exec is how to run command in the distro from Windows, as a kubeconfig
// user's exec runs it: this executable, which runs ExecCommand.
func (d *Distro) Exec(command string, args []string) (string, []string) {
	return d.helper, append([]string{ExecCommand, d.Name, d.PATH, command}, args...)
}

// Command runs name in the distro, as its login shell would find it, with no
// console window.
func (d *Distro) Command(ctx context.Context, name string, args ...string) *exec.Cmd {
	return command(ctx, d.Name, d.PATH, name, args)
}

func command(ctx context.Context, distro, pathEnv, name string, args []string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, "wsl.exe", append([]string{"-d", distro, "--exec", "env", "PATH=" + pathEnv, name}, args...)...)
	hideWindow(cmd)
	return cmd
}

// RunExec runs ExecCommand's arguments, `<distro> <PATH> <command> [args...]`,
// with this process's input, output and environment (WSLENV says which
// variables reach the distro). Its exit code is the command's.
func RunExec(args []string) (int, error) {
	if len(args) < 3 {
		return 2, fmt.Errorf("usage: kubernetic %s <distro> <PATH> <command> [args...]", ExecCommand)
	}
	cmd := command(context.Background(), args[0], args[1], args[2], args[3:])
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	err := cmd.Run()
	if exit := (*exec.ExitError)(nil); errors.As(err, &exit) {
		return exit.ExitCode(), nil
	}
	if err != nil {
		return 1, err
	}
	return 0, nil
}
