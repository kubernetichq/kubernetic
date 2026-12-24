package domain

import "time"

// The phases of a PortForward.
const (
	// PortForwardStarting: finding the pod and opening the local port.
	PortForwardStarting = "Starting"
	// PortForwardActive: listening, and connections go to Pod.
	PortForwardActive = "Active"
	// PortForwardReconnecting: the connection to the pod was lost; the port
	// stays the forward's while it finds a pod again.
	PortForwardReconnecting = "Reconnecting"
	// PortForwardFailed: the pod it names is gone, and stayed so. It says why,
	// and tries again only when told to.
	PortForwardFailed = "Failed"
)

// PortForwardTarget is what a port is forwarded to, as `kubectl
// port-forward` names it: a pod, a Service, or the pods a selector picks (a
// workload's). It names exactly one of Pod, Service and Selector.
type PortForwardTarget struct {
	Cluster   string
	Namespace string
	Pod       string
	Service   string
	Selector  string
	// Port is a number or a port's name: the Service's port, else a container's.
	Port string
	// Object is what it is forwarded for, to show ("deployment/web"); it
	// defaults to the pod or the Service.
	Object string
}

// PortForward is a port on this machine forwarded to a port of a pod in a
// cluster, run locally (kubeconfig mode).
type PortForward struct {
	ID     string
	Target PortForwardTarget
	// Address and LocalPort are where it listens; LocalPort is 0 until it does.
	Address   string
	LocalPort int
	// Pod is the pod connections go to, and PodPort its port; Pod is empty
	// while there is none.
	Pod     string
	PodPort int
	Phase   string
	// Message says why it is reconnecting or failed.
	Message string
	// LastError is the last connection that failed while it was active, such
	// as nothing listening on the pod's port.
	LastError string
	Started   time.Time
}
