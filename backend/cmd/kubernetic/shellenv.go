//go:build desktop

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

// An app started from Finder, the Dock or a desktop launcher doesn't get the
// environment a terminal has: PATH lacks Homebrew and the gcloud SDK, and
// KUBECONFIG is unset, so kubeconfig credential plugins aren't found. The app
// asks the user's login shell, as a terminal would start it, and takes what
// it says.

// shellEnvCommand is the app run by the shell to print what it was given.
const shellEnvCommand = "shell-env"

// shellEnvMarker starts what printEnv prints: an interactive shell may print
// a banner of its own first.
const shellEnvMarker = "\x00kubernetic-portal-env\x00"

// shellEnvSkipped are a shell's own, never the app's.
var shellEnvSkipped = map[string]bool{"PWD": true, "OLDPWD": true, "SHLVL": true, "_": true}

func printEnv() error {
	env := map[string]string{}
	for _, kv := range os.Environ() {
		if k, v, ok := strings.Cut(kv, "="); ok {
			env[k] = v
		}
	}
	os.Stdout.WriteString(shellEnvMarker)
	return json.NewEncoder(os.Stdout).Encode(env)
}

// importShellEnv sets what the login shell has: PATH from it, and every other
// variable this process lacks. A shell that fails or hangs is logged and the
// app goes on with what it has.
func importShellEnv(ctx context.Context, log *slog.Logger) {
	if runtime.GOOS == "windows" {
		return
	}
	env, err := shellEnv(ctx)
	if err != nil {
		log.Warn("reading the login shell's environment: credential plugins may not be found", "err", err)
		return
	}
	for k, v := range env {
		if shellEnvSkipped[k] {
			continue
		}
		if _, set := os.LookupEnv(k); set && k != "PATH" {
			continue
		}
		os.Setenv(k, v)
	}
}

func shellEnv(ctx context.Context) (map[string]string, error) {
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
		if runtime.GOOS == "darwin" {
			shell = "/bin/zsh"
		}
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	// Interactive and login: PATH is set in .zshrc as often as in .zprofile.
	cmd := exec.CommandContext(ctx, shell, "-i", "-l", "-c", shellQuote(exe)+" "+shellEnvCommand)
	var out bytes.Buffer
	cmd.Stdout, cmd.Stdin = &out, nil
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	_, after, ok := bytes.Cut(out.Bytes(), []byte(shellEnvMarker))
	if !ok {
		return nil, errors.New("the shell printed no environment")
	}
	var env map[string]string
	if err := json.Unmarshal(after, &env); err != nil {
		return nil, err
	}
	return env, nil
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
