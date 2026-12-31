package http

import (
	"encoding/base64"

	"github.com/danielgtaylor/huma/v2"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
	"github.com/kubernetichq/kubernetic/backend/notices"
)

// coreGroup stands for the core API group ("") in paths.
const coreGroup = "core"

// KubeObject is any Kubernetes object. Responses tag it with `$cluster`, and the IDP's built-ins with `$builtIn`.
type KubeObject map[string]any

func (KubeObject) Schema(huma.Registry) *huma.Schema {
	one := 1
	return &huma.Schema{
		Type:                 huma.TypeObject,
		Description:          "A Kubernetes object. Objects the API returns carry `$cluster`, the cluster they live in, and the portal's own built-ins on the hub `$builtIn`: `original` when the portal serves the copy it ships with, `customized` when an object on the hub replaces it. Both are ignored on input.",
		Required:             []string{"apiVersion", "kind", "metadata"},
		AdditionalProperties: true,
		Properties: map[string]*huma.Schema{
			"apiVersion": {Type: huma.TypeString, MinLength: &one, Examples: []any{"apps/v1"}},
			"kind":       {Type: huma.TypeString, MinLength: &one, Examples: []any{"Deployment"}},
			// No name required: a create may leave it to the API server
			// (`generateName`); update and apply refuse one without.
			"metadata": {
				Type:                 huma.TypeObject,
				AdditionalProperties: true,
				Properties: map[string]*huma.Schema{
					"name":         {Type: huma.TypeString, MinLength: &one},
					"generateName": {Type: huma.TypeString},
					"namespace":    {Type: huma.TypeString},
				},
			},
		},
	}
}

type LicensesModel struct {
	Notice    string                 `json:"notice" doc:"Kubernetic's NOTICE file."`
	License   string                 `json:"license" doc:"Kubernetic's LICENSE: Apache-2.0, but for ee/."`
	EELicense string                 `json:"eeLicense" doc:"ee/LICENSE: the Kubernetic Enterprise Edition License, for ee/ and ui/src/ee/."`
	Packages  []LicensedPackageModel `json:"packages" doc:"Every third-party package in the binary, Go's first, then npm's, each by name."`
}

type LicensedPackageModel struct {
	Name      string             `json:"name" doc:"The Go module's path or the npm package's name." example:"k8s.io/client-go"`
	Version   string             `json:"version" example:"v0.37.3"`
	Ecosystem string             `json:"ecosystem" enum:"go,npm"`
	License   string             `json:"license" doc:"In SPDX's terms, as its files read or its package.json says; empty when neither tells." example:"Apache-2.0"`
	Files     []LicenseFileModel `json:"files" doc:"Its license and notice files, as written."`
}

type LicenseFileModel struct {
	Name string `json:"name" example:"LICENSE"`
	Text string `json:"text"`
}

func licensesModel(n notices.Notices) LicensesModel {
	m := LicensesModel{Notice: n.Notice, License: n.License, EELicense: n.EELicense, Packages: make([]LicensedPackageModel, 0, len(n.Packages))}
	for _, p := range n.Packages {
		files := make([]LicenseFileModel, 0, len(p.Files))
		for _, f := range p.Files {
			files = append(files, LicenseFileModel{Name: f.Name, Text: f.Text})
		}
		m.Packages = append(m.Packages, LicensedPackageModel{Name: p.Name, Version: p.Version, Ecosystem: p.Ecosystem, License: p.License, Files: files})
	}
	return m
}

type ConfigModel struct {
	Hub            string      `json:"hub" doc:"Where the portal's own resources are, named as a cluster: the hub cluster, or in kubeconfig mode the local store, which is no Kubernetes cluster."`
	DefaultCluster string      `json:"defaultCluster" doc:"The cluster to start from, and whose types stand for the fleet's where a list spans clusters: the hub, or in kubeconfig mode the kubeconfig's current context. Empty when there is no cluster."`
	Store          string      `json:"store" doc:"The folder of the local store, in kubeconfig mode; empty in oidc mode."`
	Auth           string      `json:"auth" enum:"kubeconfig,oidc" doc:"The mode: kubeconfig (local: whoever runs the portal, on their machine, its objects in a local store) or oidc (cluster: signed in with the IdP, with a session to sign out of, its objects on the hub)."`
	Version        string      `json:"version" doc:"The portal's version, as built: what the user menu shows."`
	CreateKinds    []KindModel `json:"createKinds" doc:"What a View's actions may create (actions.create), only ever in the namespace of the object they run on. The UI holds every action to it."`
}

type KindModel struct {
	Group string `json:"group" doc:"The API group, empty for the core group."`
	Kind  string `json:"kind"`
}

type UserModel struct {
	Username    string   `json:"username"`
	DisplayName string   `json:"displayName"`
	Email       string   `json:"email"`
	Groups      []string `json:"groups"`
}

type AccessRuleModel struct {
	Clusters   []string `json:"clusters"`
	Namespaces []string `json:"namespaces,omitempty"`
	APIGroups  []string `json:"apiGroups"`
	Resources  []string `json:"resources"`
	Verbs      []string `json:"verbs"`
}

type AccessModel struct {
	User     UserModel         `json:"user"`
	Policies []string          `json:"policies" doc:"AccessPolicies that name the caller."`
	Rules    []AccessRuleModel `json:"rules"`
	Pages    []string          `json:"pages" doc:"Page names or globs the caller may open."`
	Studio   bool              `json:"studio" doc:"Whether the caller may edit Pages in the Studio."`
	// Unconfigured is true while the hub has no AccessPolicies.
	Unconfigured bool `json:"unconfigured" doc:"True while the hub has no AccessPolicies: nothing is hidden, and Kubernetes RBAC alone answers."`
}

type WhoAmIModel struct {
	User   UserModel   `json:"user"`
	Access AccessModel `json:"access"`
}

type PrinterColumnModel struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	JSONPath string `json:"jsonPath"`
	Priority int    `json:"priority,omitempty"`
}

type ResourceTypeModel struct {
	Group          string               `json:"group"`
	Version        string               `json:"version"`
	Resource       string               `json:"resource"`
	Kind           string               `json:"kind"`
	Namespaced     bool                 `json:"namespaced"`
	ShortNames     []string             `json:"shortNames,omitempty"`
	Categories     []string             `json:"categories,omitempty"`
	PrinterColumns []PrinterColumnModel `json:"printerColumns,omitempty"`
	Builtin        bool                 `json:"builtin" doc:"Served by Kubernetes itself rather than a CRD."`
}

type ClusterErrorModel struct {
	Cluster string `json:"cluster"`
	Status  int    `json:"status"`
	Reason  string `json:"reason" doc:"LoginRequired: sign in to the cluster again (POST /api/clusters/{cluster}/login)."`
	Message string `json:"message"`
}

type TableColumnModel struct {
	Name        string `json:"name"`
	Type        string `json:"type" doc:"string, integer, number, boolean or date."`
	Format      string `json:"format,omitempty" doc:"name for the column that holds the object's name."`
	Description string `json:"description,omitempty"`
	Priority    int    `json:"priority,omitempty" doc:"Above 0, kubectl shows the column with -o wide only."`
}

type ListModel struct {
	Items            []KubeObject        `json:"items" doc:"Each with its row in the table, by column name, in $cells."`
	Columns          []TableColumnModel  `json:"columns" doc:"The columns of the type's table, as its API server defines them for kubectl get. Empty where it prints none."`
	Errors           []ClusterErrorModel `json:"errors" doc:"Clusters that failed during a fan-out. The list is partial when non-empty."`
	ResourceVersions map[string]string   `json:"resourceVersions" doc:"The list's resourceVersion in each cluster that answered: where a watch starts."`
}

func toAccessModel(a domain.Access) AccessModel {
	rules := make([]AccessRuleModel, len(a.Rules))
	for i, r := range a.Rules {
		rules[i] = AccessRuleModel(r)
	}
	return AccessModel{User: UserModel(a.User), Policies: a.Policies, Rules: rules, Pages: a.Pages, Studio: a.Studio, Unconfigured: a.Unconfigured}
}

func toResourceTypeModels(ts []domain.ResourceType) []ResourceTypeModel {
	out := make([]ResourceTypeModel, len(ts))
	for i, t := range ts {
		cols := make([]PrinterColumnModel, len(t.PrinterColumns))
		for j, c := range t.PrinterColumns {
			cols[j] = PrinterColumnModel(c)
		}
		out[i] = ResourceTypeModel{
			Group: t.Group, Version: t.Version, Resource: t.Resource, Kind: t.Kind,
			Namespaced: t.Namespaced, ShortNames: t.ShortNames, Categories: t.Categories,
			PrinterColumns: cols, Builtin: t.Builtin,
		}
	}
	return out
}

func toListModel(l domain.ListResult) ListModel {
	items := make([]KubeObject, len(l.Items))
	for i, o := range l.Items {
		items[i] = KubeObject(o)
	}
	errs := make([]ClusterErrorModel, len(l.Errors))
	for i, e := range l.Errors {
		errs[i] = ClusterErrorModel(e)
	}
	rvs := l.ResourceVersions
	if rvs == nil {
		rvs = map[string]string{}
	}
	cols := make([]TableColumnModel, len(l.Columns))
	for i, c := range l.Columns {
		cols[i] = TableColumnModel(c)
	}
	return ListModel{Items: items, Columns: cols, Errors: errs, ResourceVersions: rvs}
}

type ClusterCandidateModel struct {
	Name     string `json:"name" doc:"What the Cluster registering it must be named: the hub's name, or a kubeconfig context's."`
	Server   string `json:"server" doc:"Its API server's URL."`
	Provider string `json:"provider" enum:"gke,eks,aks,kind,k3s,openshift" doc:"Who runs it, guessed from the server's URL."`
	Hub      bool   `json:"hub" doc:"Whether it is the hub."`
}

func toClusterCandidateModels(cs []domain.ClusterCandidate) []ClusterCandidateModel {
	out := make([]ClusterCandidateModel, len(cs))
	for i, c := range cs {
		out[i] = ClusterCandidateModel(c)
	}
	return out
}

type ServiceRefModel struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Port      string `json:"port" doc:"The port's name, or its number."`
	Scheme    string `json:"scheme" enum:"http,https"`
}

type RouteRefModel struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Host      string `json:"host,omitempty" doc:"The Route's host, queried over https. Empty when it couldn't be read."`
	CAData    string `json:"caData,omitempty" doc:"Base64 PEM of the router's CA, which signs its certificate. Omitted: the system's roots."`
}

type MetricsCandidateModel struct {
	Service   *ServiceRefModel `json:"service,omitempty" doc:"A Service, queried through the API server's service proxy. Exactly one of service and route."`
	Route     *RouteRefModel   `json:"route,omitempty" doc:"OpenShift's Route to its own querier, queried at its host with your credentials."`
	Kind      string           `json:"kind" enum:"prometheus,thanos"`
	Reachable bool             `json:"reachable" doc:"Whether it answered the Prometheus HTTP API, as you."`
	Version   string           `json:"version,omitempty" doc:"The version it reported."`
	Message   string           `json:"message,omitempty" doc:"Why it isn't reachable."`
}

func toMetricsCandidateModels(ms []domain.MetricsCandidate) []MetricsCandidateModel {
	out := make([]MetricsCandidateModel, len(ms))
	for i, m := range ms {
		out[i] = MetricsCandidateModel{Kind: m.Kind, Reachable: m.Reachable, Version: m.Version, Message: m.Message}
		if r := m.Route; r != nil {
			out[i].Route = &RouteRefModel{Namespace: r.Namespace, Name: r.Name, Host: r.Host}
			if len(r.CAData) > 0 {
				out[i].Route.CAData = base64.StdEncoding.EncodeToString(r.CAData)
			}
		} else {
			svc := ServiceRefModel(m.Service)
			out[i].Service = &svc
		}
	}
	return out
}

type SealingControllerModel struct {
	Namespace   string `json:"namespace" doc:"The namespace of the controller's Service." example:"kube-system"`
	Name        string `json:"name" doc:"The name of the controller's Service." example:"sealed-secrets-controller"`
	Certificate string `json:"certificate,omitempty" doc:"The certificate to seal with, in PEM: public."`
	Message     string `json:"message,omitempty" doc:"Why there is no certificate."`
}

func toSealingControllerModels(cs []domain.SealingController) []SealingControllerModel {
	out := make([]SealingControllerModel, len(cs))
	for i, c := range cs {
		out[i] = SealingControllerModel{Namespace: c.Service.Namespace, Name: c.Service.Name, Certificate: c.Certificate, Message: c.Message}
	}
	return out
}

type LicenseModel struct {
	Free     bool                  `json:"free" doc:"Without a license key: the free allowance."`
	Clusters ClusterAllowanceModel `json:"clusters"`
}

type ClusterAllowanceModel struct {
	Limit      int `json:"limit" doc:"How many clusters the installation reaches, the hub's own included."`
	Registered int `json:"registered" doc:"How many are registered with it, the hub's own included. Past the limit, the oldest are reached."`
}

type UpdatesModel struct {
	Checked bool         `json:"checked" doc:"Whether a check for a newer version has answered: with no latest, this version is the latest. False while updates.check is off, and until a check answers."`
	Latest  *UpdateModel `json:"latest,omitempty" doc:"A newer version than the one running, when one is out."`
}

type UpdateModel struct {
	Version   string         `json:"version" example:"5.2.0"`
	Notes     string         `json:"notes" doc:"Its section of the changelog, Markdown."`
	URL       string         `json:"url" doc:"Its GitHub Release: the notes, and every download." format:"uri"`
	Download  *DownloadModel `json:"download,omitempty" doc:"The desktop app for this platform: only in the desktop app."`
	ManagedBy string         `json:"managedBy,omitempty" doc:"The package manager that installed the desktop app, to update it with: no download is offered then." example:"Homebrew"`
	Undecided bool           `json:"undecided,omitempty" doc:"The desktop app is still finding out how it is updated (installed, downloaded, or by a package manager): ask again in a moment."`
	// Never omitted: false says to open the download instead.
	Installable bool                `json:"installable" doc:"Whether the app can install it in its own place and reopen (POST /api/updates/install)."`
	Install     *UpdateInstallModel `json:"install,omitempty" doc:"How far installing it has got, once asked for."`
}

type UpdateInstallModel struct {
	Phase   string `json:"phase" enum:"downloading,installing,restarting,failed" doc:"After restarting the app quits, and the new version opens. Failed left the app as it was."`
	Percent int    `json:"percent" doc:"How much is downloaded, 0 to 100."`
	Error   string `json:"error,omitempty" doc:"Why it failed."`
}

type DownloadModel struct {
	URL       string `json:"url" format:"uri"`
	MinimumOS string `json:"minimumOs,omitempty" doc:"What it needs to run." example:"macOS 11.0"`
}

func updatesModel(u *domain.Update, checked bool) UpdatesModel {
	m := UpdatesModel{Checked: checked}
	if u != nil {
		m.Latest = &UpdateModel{Version: u.Version, Notes: u.Notes, URL: u.URL, ManagedBy: u.ManagedBy, Undecided: u.Undecided, Installable: u.Installable}
		if i := u.Install; i != nil {
			m.Latest.Install = &UpdateInstallModel{Phase: string(i.Phase), Percent: i.Percent, Error: i.Error}
		}
		if u.Download != nil {
			m.Latest.Download = &DownloadModel{URL: u.Download.URL, MinimumOS: u.Download.MinimumOS}
		}
	}
	return m
}
