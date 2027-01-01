// Package http serves the IDP's REST API, its OpenAPI docs and the UI.
package http

import (
	"context"
	"encoding/json"
	"io/fs"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
	"github.com/kubernetichq/kubernetic/backend/notices"
)

// Options configures the handler.
type Options struct {
	Version string
	// Lifetime ends once the handler is replaced (a config reloaded): its
	// watch connections close then, and the UI opens them again on the
	// handler in use. Nil: they last as long as their requests.
	Lifetime context.Context
	// UI is the built single-page app, served for every path the API doesn't own.
	UI fs.FS
	// LocalOnly refuses requests that don't come from this machine's browser:
	// for when the server acts with the credentials of whoever runs it.
	LocalOnly bool
	// LocalToken, with LocalOnly, is the secret the browser must have been
	// given (in the link the portal opens with) before it is answered.
	// Empty: any request localOnly lets through is.
	LocalToken string
	// AuthMode is how users are known: kubeconfig or oidc.
	AuthMode string
	// LocalStore is the folder the IDP's own objects are files in, when it
	// runs locally; empty when the hub cluster holds them.
	LocalStore string
	// Sessions signs users in, in oidc mode; nil otherwise. Every request
	// then needs a session, and runs as its caller.
	Sessions *app.Sessions
	// PublicURL is where browsers reach the IDP, in oidc mode.
	PublicURL string
	// CreateKinds is what a View's actions may create.
	CreateKinds []KindModel
	// Licenses is the license notices the binary carries (backend/notices);
	// nil for one built without them.
	Licenses *notices.Notices
	// Updates is what the last check for a newer version found; nil: none
	// is made.
	Updates Updates
	// InstallUpdate, in a desktop app that can replace itself, starts
	// installing what Updates found; nil anywhere else.
	InstallUpdate func() error
	// CheckUpdates, run locally, checks for a newer version now, because the
	// user asked; nil in oidc mode, where users don't upgrade the portal.
	CheckUpdates func(context.Context) error
}

// Updates tells of a newer version than the one running (app.Updates).
type Updates interface {
	Available() (update *domain.Update, checked bool)
}

// NewHandler serves the API under /api, its docs under /docs (spec at
// /openapi.json and /openapi.yaml) and the UI everywhere else.
func NewHandler(svc *app.Service, opts Options) http.Handler {
	huma.NewError = newHumaError

	mux := http.NewServeMux()
	config := huma.DefaultConfig("Kubernetic", opts.Version)
	// No `$schema` link in responses: objects go back to clusters as they came.
	config.CreateHooks = nil
	config.Info.Description = "The API of Kubernetic, the Kubernetes-native developer portal: a multi-cluster proxy over the Kubernetes API. Every call acts as the caller, " +
		"on the cluster it names; a list may name a glob (`prod-*`) or `*` to fan out across the fleet. " +
		"In paths, `core` stands for the core API group."
	api := humago.New(statusOnce{mux}, config)
	register(api, svc, opts)
	registerPortForwards(api, svc)
	if opts.Sessions != nil {
		registerAuth(api, opts.Sessions, strings.HasPrefix(opts.PublicURL, "https://"))
	}

	mux.Handle("GET /api/clusters/{cluster}/pods/{namespace}/{name}/exec", &execHandler{svc: svc})
	mux.Handle("GET /api/watch", &watchHandler{svc: svc, lifetime: opts.Lifetime})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, &APIError{Status: http.StatusNotFound, Reason: "NotFound", Message: "no such endpoint: " + r.Method + " " + r.URL.Path})
	})
	mux.Handle("/", spa(opts.UI))

	var h http.Handler = noStore(mux)
	if opts.Sessions != nil {
		h = sameOrigin(opts.PublicURL, authenticate(opts.Sessions, h))
	}
	if opts.LocalOnly {
		h = localOnly(opts.LocalToken, h)
	}
	return h
}

type ClusterPath struct {
	Cluster string `path:"cluster" doc:"A cluster name. Lists also take a glob (prod-*) or * to fan out." example:"hub"`
}

type TypePath struct {
	ClusterPath
	Group    string `path:"group" doc:"API group; core for the core group." example:"apps"`
	Version  string `path:"version" example:"v1"`
	Resource string `path:"resource" doc:"Plural resource name." example:"deployments"`
}

func (p TypePath) typeRef() domain.TypeRef {
	group := p.Group
	if group == coreGroup {
		group = ""
	}
	return domain.TypeRef{Cluster: p.Cluster, Group: group, Version: p.Version, Resource: p.Resource}
}

type ObjectPath struct {
	TypePath
	Name      string `path:"name"`
	Namespace string `query:"namespace" doc:"Namespace of a namespaced object."`
}

func (p ObjectPath) ref() domain.ObjectRef {
	return domain.ObjectRef{TypeRef: p.typeRef(), Namespace: p.Namespace, Name: p.Name}
}

type body[T any] struct {
	Body T
}

type ObjectInput struct {
	ClusterPath
	Body KubeObject
}

func register(api huma.API, svc *app.Service, opts Options) {
	const objects = "/api/clusters/{cluster}/resources/{group}/{version}/{resource}"
	tagIDP, tagObjects, tagPods := []string{"Portal"}, []string{"Objects"}, []string{"Pods"}

	huma.Register(api, huma.Operation{
		OperationID: "get-config", Method: http.MethodGet, Path: "/api/config", Tags: tagIDP,
		Summary: "Get the portal's configuration", Description: "What the UI needs to know before it starts.",
	}, func(ctx context.Context, _ *struct{}) (*body[ConfigModel], error) {
		return &body[ConfigModel]{Body: ConfigModel{Hub: svc.Hub(), DefaultCluster: svc.DefaultCluster(), Store: opts.LocalStore, Auth: opts.AuthMode, Version: opts.Version, CreateKinds: append([]KindModel{}, opts.CreateKinds...)}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-licenses", Method: http.MethodGet, Path: "/api/licenses", Tags: tagIDP,
		Summary: "Get the license notices",
		Description: "Kubernetic's own license and NOTICE, and the copyright and license files of every third-party package the binary carries: " +
			"the Go modules it links and the npm packages its UI bundles. 404 for a binary built without them.",
	}, func(ctx context.Context, _ *struct{}) (*body[LicensesModel], error) {
		if opts.Licenses == nil {
			return nil, &APIError{Status: http.StatusNotFound, Reason: "NotFound", Message: notices.ErrMissing.Error()}
		}
		return &body[LicensesModel]{Body: licensesModel(*opts.Licenses)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "whoami", Method: http.MethodGet, Path: "/api/whoami", Tags: tagIDP,
		Summary:     "Get the caller and their access",
		Description: "The caller as the hub authenticates them, and the rules of every AccessPolicy that names them. The UI shows or hides with these; Kubernetes RBAC enforces.",
	}, func(ctx context.Context, _ *struct{}) (*body[WhoAmIModel], error) {
		a, err := svc.WhoAmI(ctx)
		if err != nil {
			return nil, toHTTP(err)
		}
		m := toAccessModel(a)
		return &body[WhoAmIModel]{Body: WhoAmIModel{User: m.User, Access: m}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "login", Method: http.MethodPost, Path: "/api/clusters/{cluster}/login", Tags: tagIDP, DefaultStatus: http.StatusNoContent,
		Summary: "Sign in to a cluster again",
		Description: "After a `LoginRequired` error: renews your login to the cluster with the command `kubeconfig.logins` configures for its credential plugin " +
			"(`gcloud auth login` for GKE, which signs in through the browser), or, for an OpenShift token `oc login` wrote, by signing in to OpenShift's OAuth server " +
			"through the browser as `oc login --web` does and keeping the new token in the kubeconfig; returns once you have signed in. Kubeconfig mode only.",
	}, func(ctx context.Context, in *ClusterPath) (*struct{}, error) {
		return nil, toHTTP(svc.Login(ctx, in.Cluster))
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-updates", Method: http.MethodGet, Path: "/api/updates", Tags: tagIDP,
		Summary: "Get whether a newer version is out",
		Description: "What the portal's last check of www.kubernetic.com's latest.json found (`updates.check`: at start, then once a day). " +
			"A check that fails is not an error: it keeps what the last one found. Nothing while checks are off.",
	}, func(ctx context.Context, _ *struct{}) (*body[UpdatesModel], error) {
		var m UpdatesModel
		if opts.Updates != nil {
			m = updatesModel(opts.Updates.Available())
		}
		return &body[UpdatesModel]{Body: m}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "check-updates", Method: http.MethodPost, Path: "/api/updates/check", Tags: tagIDP,
		Summary: "Check for a newer version now",
		Description: "Run locally only: asks www.kubernetic.com's latest.json now, whenever the last check was and even with `updates.check` off, and answers what `GET /api/updates` then does. " +
			"Unlike the daily check it says when it fails: a 503, or a 409 for a build from source, which has no updates. A 405 in oidc mode.",
	}, func(ctx context.Context, _ *struct{}) (*body[UpdatesModel], error) {
		if opts.CheckUpdates == nil {
			return nil, &APIError{Status: http.StatusMethodNotAllowed, Reason: "MethodNotAllowed", Message: "this portal checks for updates by itself, as its config says"}
		}
		if err := opts.CheckUpdates(ctx); err != nil {
			return nil, toHTTP(err)
		}
		return &body[UpdatesModel]{Body: updatesModel(opts.Updates.Available())}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "install-update", Method: http.MethodPost, Path: "/api/updates/install", Tags: tagIDP, DefaultStatus: http.StatusAccepted,
		Summary: "Install the newer version and reopen",
		Description: "The desktop app only, when `latest.installable`: downloads the new version, checks that it is ours (its checksum, and on macOS and Windows its signature), puts it in the running app's place and reopens it. " +
			"Returns at once: `GET /api/updates` says how far it has got (`latest.install`). A 405 anywhere else, a 409 when there is nothing to install.",
	}, func(context.Context, *struct{}) (*struct{}, error) {
		if opts.InstallUpdate == nil {
			return nil, &APIError{Status: http.StatusMethodNotAllowed, Reason: "MethodNotAllowed", Message: "this portal doesn't install its own updates"}
		}
		return nil, toHTTP(opts.InstallUpdate())
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-license", Method: http.MethodGet, Path: "/api/license", Tags: tagIDP,
		Summary: "Get what this installation may reach",
		Description: "An installation on a cluster reaches its hub and, without a license key, one more cluster (the free allowance): those registered first. " +
			"This says the limit and how many clusters are registered against it, the hub's own included. A 404 where nothing is limited: run locally, every cluster is free.",
	}, func(ctx context.Context, _ *struct{}) (*body[LicenseModel], error) {
		l, err := svc.License(ctx)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[LicenseModel]{Body: LicenseModel{Free: l.Free, Clusters: ClusterAllowanceModel(l.Clusters)}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "list-cluster-candidates", Method: http.MethodGet, Path: "/api/setup/clusters", Tags: tagIDP,
		Summary: "List the clusters you could register",
		Description: "The clusters the portal reaches by name, before a `Cluster` registers them: the hub first, then, in kubeconfig mode, every other kubeconfig context. " +
			"A cluster reached through a `Cluster`'s `spec.server` is never among them: the portal dials a server only once a `Cluster` on the hub names it.",
	}, func(ctx context.Context, _ *struct{}) (*body[[]ClusterCandidateModel], error) {
		cs, err := svc.ClusterCandidates(ctx)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[[]ClusterCandidateModel]{Body: toClusterCandidateModels(cs)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "discover-metrics", Method: http.MethodGet, Path: "/api/clusters/{cluster}/metrics/discovery", Tags: tagIDP,
		Summary: "Find a cluster's Prometheus",
		Description: "The Services that look like a Prometheus or a Thanos Querier, best first, each asked for its build info through the API server's service proxy, as you. " +
			"Needs list on Services in every namespace, and get on `services/proxy` to reach each. Nothing is recorded: register your choice in the `Cluster`'s `spec.metrics`.",
	}, func(ctx context.Context, in *ClusterPath) (*body[[]MetricsCandidateModel], error) {
		ms, err := svc.DiscoverMetrics(ctx, in.Cluster)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[[]MetricsCandidateModel]{Body: toMetricsCandidateModels(ms)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "list-sealing-controllers", Method: http.MethodGet, Path: "/api/clusters/{cluster}/sealing/controllers", Tags: tagIDP,
		Summary: "Find a cluster's Sealed Secrets controllers",
		Description: "The Sealed Secrets controllers of a cluster, each with the public certificate to seal values for it, read through the API server's service proxy, as you. " +
			"Looked for among the Services, or, where you may not list those, in the namespaces it is usually installed in. Values are sealed by the caller (as `kubeseal` does): nothing here takes one.",
	}, func(ctx context.Context, in *ClusterPath) (*body[[]SealingControllerModel], error) {
		cs, err := svc.SealingControllers(ctx, in.Cluster)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[[]SealingControllerModel]{Body: toSealingControllerModels(cs)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "query-metrics-range", Method: http.MethodGet, Path: "/api/clusters/{cluster}/metrics/query_range", Tags: tagIDP,
		Summary: "Query a cluster's Prometheus over time",
		Description: "A PromQL range query on the Prometheus the cluster's `Cluster` names in `spec.metrics`: the entry named `source`, else its default (`default: true`), through the API server's service proxy, as you. " +
			"Answers Prometheus' `data` (`resultType` and `result`). 404 when the cluster has no monitoring set up; needs get on the Cluster and on `services/proxy` for its Service.",
	}, func(ctx context.Context, in *struct {
		ClusterPath
		Source string `query:"source" maxLength:"317" pattern:"^[a-z0-9]([-a-z0-9]*[a-z0-9])?(/[a-z0-9]([-.a-z0-9]*[a-z0-9])?)?$" doc:"The name of one of the Cluster's spec.metrics: namespace/name, as discovery names them, or a DNS label of one's own. Omitted, or one it doesn't name: its default." example:"postgres-operator/crunchy-prometheus"`
		Query  string `query:"query" required:"true" minLength:"1" maxLength:"8192" doc:"PromQL." example:"sum(rate(container_cpu_usage_seconds_total{namespace=\"payments\"}[5m]))"`
		Start  string `query:"start" required:"true" doc:"RFC 3339 or Unix seconds." example:"1758700000"`
		End    string `query:"end" required:"true" doc:"RFC 3339 or Unix seconds." example:"1758703600"`
		Step   string `query:"step" required:"true" doc:"A duration (60s) or seconds." example:"60s"`
	}) (*body[json.RawMessage], error) {
		data, err := svc.QueryRange(ctx, in.Cluster, domain.RangeQuery{Source: in.Source, Query: in.Query, Start: in.Start, End: in.End, Step: in.Step})
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[json.RawMessage]{Body: data}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "discover", Method: http.MethodGet, Path: "/api/clusters/{cluster}/discovery", Tags: tagObjects,
		Summary: "List a cluster's resource types", Description: "Every listable type the cluster serves, at its preferred version.",
	}, func(ctx context.Context, in *ClusterPath) (*body[[]ResourceTypeModel], error) {
		ts, err := svc.Discovery(ctx, in.Cluster)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[[]ResourceTypeModel]{Body: toResourceTypeModels(ts)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "list-objects", Method: http.MethodGet, Path: objects, Tags: tagObjects,
		Summary: "List objects",
		Description: "Lists one cluster, or fans out when the cluster is a glob. A fan-out skips clusters the caller can't read or that don't serve the type, and reports the ones that failed in `errors`. " +
			"`resourceVersions` is where a watch over the `/api/watch` WebSocket starts in each cluster to see every change after this list.",
	}, func(ctx context.Context, in *struct {
		TypePath
		Namespace     string `query:"namespace" doc:"Only this namespace; empty for all."`
		LabelSelector string `query:"labelSelector" example:"app=web"`
		Name          string `query:"name" doc:"Only the objects of this name."`
		MetadataOnly  bool   `query:"metadataOnly" doc:"Each object's metadata and its row's cells alone, never the rest: how Secrets are listed."`
	}) (*body[ListModel], error) {
		l, err := svc.List(ctx, domain.ListQuery{TypeRef: in.typeRef(), Namespace: in.Namespace, LabelSelector: in.LabelSelector, Name: in.Name, MetadataOnly: in.MetadataOnly})
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[ListModel]{Body: toListModel(l)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-object", Method: http.MethodGet, Path: objects + "/{name}", Tags: tagObjects,
		Summary: "Get an object",
	}, func(ctx context.Context, in *struct {
		ObjectPath
		MetadataOnly bool `query:"metadataOnly" doc:"Its metadata and its row's cells alone, never the rest: how a Secret is shown."`
	}) (*body[KubeObject], error) {
		ref := in.ref()
		ref.MetadataOnly = in.MetadataOnly
		o, err := svc.Get(ctx, ref)
		return objectOut(o, err)
	})

	huma.Register(api, huma.Operation{
		OperationID: "patch-object", Method: http.MethodPatch, Path: objects + "/{name}", Tags: tagObjects,
		Summary: "Merge-patch an object", Description: "A JSON merge patch (RFC 7386): the fields it sets replace, `null` removes.",
	}, func(ctx context.Context, in *struct {
		ObjectPath
		Subresource string `query:"subresource" enum:"status" doc:"Patch its status subresource instead: the body holds status alone."`
		Body        map[string]any
	}) (*body[KubeObject], error) {
		patch := svc.Patch
		if in.Subresource == "status" {
			patch = svc.PatchStatus
		}
		o, err := patch(ctx, in.ref(), in.Body)
		return objectOut(o, err)
	})

	huma.Register(api, huma.Operation{
		OperationID: "delete-object", Method: http.MethodDelete, Path: objects + "/{name}", Tags: tagObjects,
		Summary: "Delete an object", DefaultStatus: http.StatusNoContent,
	}, func(ctx context.Context, in *ObjectPath) (*struct{}, error) {
		return nil, toHTTP(svc.Delete(ctx, in.ref()))
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-logs", Method: http.MethodGet, Path: objects + "/{name}/log", Tags: tagPods,
		Summary: "Get a container's logs", Description: "The last lines of a pod's container, each prefixed with its RFC 3339 timestamp.",
	}, func(ctx context.Context, in *struct {
		ObjectPath
		Container string `query:"container" required:"true"`
		Previous  bool   `query:"previous" doc:"The logs of its run before it last restarted, as kubectl logs --previous gives."`
	}) (*body[[]string], error) {
		lines, err := svc.Logs(ctx, in.ref(), in.Container, in.Previous)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &body[[]string]{Body: lines}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "create-object", Method: http.MethodPost, Path: "/api/clusters/{cluster}/objects", Tags: tagObjects,
		Summary: "Create an object", Description: "A namespaced object without a namespace goes in `default`.",
		DefaultStatus: http.StatusCreated,
	}, func(ctx context.Context, in *ObjectInput) (*body[KubeObject], error) {
		o, err := svc.Create(ctx, in.Cluster, domain.Object(in.Body))
		return objectOut(o, err)
	})

	huma.Register(api, huma.Operation{
		OperationID: "update-object", Method: http.MethodPut, Path: "/api/clusters/{cluster}/objects", Tags: tagObjects,
		Summary: "Replace an object", Description: "Fails with 409 when `metadata.resourceVersion` is stale.",
	}, func(ctx context.Context, in *ObjectInput) (*body[KubeObject], error) {
		o, err := svc.Update(ctx, in.Cluster, domain.Object(in.Body))
		return objectOut(o, err)
	})

	huma.Register(api, huma.Operation{
		OperationID: "apply-object", Method: http.MethodPatch, Path: "/api/clusters/{cluster}/objects", Tags: tagObjects,
		Summary:     "Server-side apply an object",
		Description: "Creates the object if missing; otherwise sets the fields it carries and leaves the rest alone. Applied as field manager `kubernetic`, taking over conflicting fields. How forms save edits.",
	}, func(ctx context.Context, in *ObjectInput) (*body[KubeObject], error) {
		o, err := svc.Apply(ctx, in.Cluster, domain.Object(in.Body))
		return objectOut(o, err)
	})
}

func objectOut(o domain.Object, err error) (*body[KubeObject], error) {
	if err != nil {
		return nil, toHTTP(err)
	}
	return &body[KubeObject]{Body: KubeObject(o)}, nil
}
