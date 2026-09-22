package domain

import "io"

// TerminalSize is a TTY's size in character cells.
type TerminalSize struct {
	Cols uint16
	Rows uint16
}

// ExecStreams connects an interactive process in a container to its caller.
// The process runs with a TTY, so stdout and stderr arrive as one stream.
type ExecStreams struct {
	Stdin  io.Reader
	Stdout io.Writer
	// Resize delivers terminal size changes; closed when the caller is gone.
	Resize <-chan TerminalSize
}
