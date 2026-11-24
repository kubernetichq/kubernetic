package wsl

import (
	"os/exec"
	"syscall"
)

// createNoWindow keeps a console program from opening a console window: the
// desktop app has none to lend it.
const createNoWindow = 0x08000000

func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
