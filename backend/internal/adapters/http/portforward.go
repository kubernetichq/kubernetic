package http

import (
	"context"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

type PortForwardTargetModel struct {
	Cluster   string `json:"cluster" minLength:"1"`
	Namespace string `json:"namespace" minLength:"1"`
	Pod       string `json:"pod,omitempty" doc:"A pod to forward to. Name exactly one of pod, service and selector."`
	Service   string `json:"service,omitempty" doc:"A Service: its port goes to the target port of one of the pods it selects, ready ones first."`
	Selector  string `json:"selector,omitempty" doc:"A label selector, such as a workload's: one of the pods it picks, ready ones first."`
	Port      string `json:"port" minLength:"1" doc:"A port number, or a port's name: the Service's, else a container's." example:"8080"`
	Object    string `json:"object,omitempty" doc:"What it is forwarded for, to show: deployment/web. Defaults to the pod or the Service."`
}

type StartPortForwardModel struct {
	PortForwardTargetModel
	LocalPort int `json:"localPort,omitempty" minimum:"0" maximum:"65535" doc:"The port on this machine; 0 or none for the pod's own port number (the Service's port, for a Service) when it is free and not privileged, else any."`
}

type PortForwardModel struct {
	ID        string                 `json:"id"`
	Target    PortForwardTargetModel `json:"target"`
	Address   string                 `json:"address" doc:"Where it listens: this machine only." example:"127.0.0.1"`
	LocalPort int                    `json:"localPort" doc:"The port it listens on; 0 until it does."`
	Pod       string                 `json:"pod,omitempty" doc:"The pod connections go to; none while it finds one."`
	PodPort   int                    `json:"podPort" doc:"The pod's port connections reach."`
	Phase     string                 `json:"phase" enum:"Starting,Active,Reconnecting,Failed" doc:"Reconnecting: it lost its pod and is finding one, keeping its port. Failed: the pod it names is gone, and stayed so; it tries again only when told to."`
	Message   string                 `json:"message,omitempty" doc:"Why it is reconnecting or failed."`
	LastError string                 `json:"lastError,omitempty" doc:"The last connection that failed, such as nothing listening on the pod's port."`
	Started   time.Time              `json:"started"`
}

func toPortForwardModel(f domain.PortForward) PortForwardModel {
	return PortForwardModel{
		ID: f.ID, Target: PortForwardTargetModel(f.Target), Address: f.Address, LocalPort: f.LocalPort,
		Pod: f.Pod, PodPort: f.PodPort, Phase: f.Phase, Message: f.Message, LastError: f.LastError, Started: f.Started,
	}
}

func registerPortForwards(api huma.API, svc *app.Service) {
	tag := []string{"Port forwards"}
	const local = " Run locally (kubeconfig mode) only: the port is on this machine."

	huma.Register(api, huma.Operation{
		OperationID: "list-port-forwards", Method: http.MethodGet, Path: "/api/portforwards", Tags: tag,
		Summary: "List port forwards", Description: "The ports forwarded to pods, oldest first." + local,
	}, func(ctx context.Context, _ *struct{}) (*body[[]PortForwardModel], error) {
		fs, err := svc.PortForwards()
		if err != nil {
			return nil, toHTTP(err)
		}
		out := make([]PortForwardModel, len(fs))
		for i, f := range fs {
			out[i] = toPortForwardModel(f)
		}
		return &body[[]PortForwardModel]{Body: out}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "start-port-forward", Method: http.MethodPost, Path: "/api/portforwards", Tags: tag, DefaultStatus: http.StatusCreated,
		Summary: "Forward a port to a pod",
		Description: "`kubectl port-forward`, as you: listens on 127.0.0.1 and forwards each connection to a pod's port, until stopped or the portal exits. " +
			"Returns once it listens. Needs `create` on `pods/portforward`. A forward to a Service or a selector that loses its pod finds another, keeping its port." + local,
	}, func(ctx context.Context, in *body[StartPortForwardModel]) (*body[PortForwardModel], error) {
		f, err := svc.StartPortForward(ctx, domain.PortForwardTarget(in.Body.PortForwardTargetModel), in.Body.LocalPort)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[PortForwardModel]{Body: toPortForwardModel(f)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "reconnect-port-forward", Method: http.MethodPost, Path: "/api/portforwards/{id}/reconnect", Tags: tag,
		Summary:     "Reconnect a port forward",
		Description: "Has a forward that is reconnecting or failed try again now, on the same port. Returns at once, before it has; one that is active is left alone." + local,
	}, func(ctx context.Context, in *struct {
		ID string `path:"id"`
	}) (*body[PortForwardModel], error) {
		f, err := svc.ReconnectPortForward(in.ID)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[PortForwardModel]{Body: toPortForwardModel(f)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "stop-port-forward", Method: http.MethodDelete, Path: "/api/portforwards/{id}", Tags: tag, DefaultStatus: http.StatusNoContent,
		Summary: "Stop a port forward", Description: "Ends it and frees its port." + local,
	}, func(ctx context.Context, in *struct {
		ID string `path:"id"`
	}) (*struct{}, error) {
		return nil, toHTTP(svc.StopPortForward(in.ID))
	})
}
