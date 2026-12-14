//go:build !desktop

package main

import "context"

// defaultCommand is what runs with no command named.
const defaultCommand = "serve"

// serverCommands says whether this build serves the portal for others:
// serve, install and github. The CLI and the image do.
const serverCommands = true

const usage = `Usage: kubernetic [command] [flags]

Commands:
  serve     Serve the portal: the API, its docs at /docs, and the UI (default)
  install   Install the portal's CRDs and starting AccessPolicies on the hub
  github    Serve GitHub's repositories and open pull requests as a Kubernetes
            API, in the cluster, behind an APIService (a config of its own)
  version   Print the version
  licenses  Print the license, and the third-party notices it carries

Configuration is built in, for running on your machine. An application.yaml
here, or the file $CONFIG_FILE names, changes what it sets.
`

// extraCommand runs a command only some builds have: none in this one.
func extraCommand(context.Context, string, []string) (bool, error) {
	return false, nil
}
