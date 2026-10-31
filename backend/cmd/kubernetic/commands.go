//go:build !desktop

package main

import "context"

// defaultCommand is what runs with no command named.
const defaultCommand = "serve"

// extraCommand runs a command only some builds have: none in this one.
func extraCommand(context.Context, string, []string) (bool, error) {
	return false, nil
}
