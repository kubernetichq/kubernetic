// Package domain holds the IDP's core types. The IDP is a multi-cluster proxy
// over the Kubernetes API, so its objects are Kubernetes objects: kept as
// unstructured maps, because any type in any cluster must pass through.
package domain

import (
	"slices"
	"strings"
)

// ClusterField tags every object the API returns with the cluster it lives in.
const ClusterField = "$cluster"

// BuiltInField tags the IDP objects that ship with the IDP (see app.BuiltIns):
// BuiltInOriginal when the IDP serves its own copy, BuiltInCustomized when an
// object on the hub replaces it.
const BuiltInField = "$builtIn"

const (
	BuiltInOriginal   = "original"
	BuiltInCustomized = "customized"
)

// CellsField holds a listed object's row in its type's table, as the API
// server prints it for `kubectl get`: each cell by its column's name (see
// TableColumn). Absent where the server prints no table.
const CellsField = "$cells"

// PrintedAtField says when a row whose cells hold a time relative to then
// (a Pod's Restarts, `14 (2m ago)`) was printed, so a client can count it on.
// On those rows alone.
const PrintedAtField = "$printedAt"

// IsClientField tells the fields the API adds to the objects it returns
// (`$cluster`, `$builtIn`, `$cells`) from the object's own.
func IsClientField(key string) bool { return strings.HasPrefix(key, "$") }

// Object is a Kubernetes object as JSON: apiVersion, kind, metadata, and the rest.
type Object map[string]any

func (o Object) APIVersion() string { s, _ := o["apiVersion"].(string); return s }
func (o Object) Kind() string       { s, _ := o["kind"].(string); return s }

func (o Object) Metadata() map[string]any {
	m, _ := o["metadata"].(map[string]any)
	return m
}

func (o Object) Name() string {
	s, _ := o.Metadata()["name"].(string)
	return s
}

func (o Object) Namespace() string {
	s, _ := o.Metadata()["namespace"].(string)
	return s
}

func (o Object) Labels() map[string]any {
	m, _ := o.Metadata()["labels"].(map[string]any)
	return m
}

// Group is the API group of the object's apiVersion; "" for the core group.
func (o Object) Group() string {
	group, _ := SplitAPIVersion(o.APIVersion())
	return group
}

// SplitAPIVersion splits "apps/v1" into "apps", "v1" and "v1" into "", "v1".
func SplitAPIVersion(apiVersion string) (group, version string) {
	if group, version, ok := strings.Cut(apiVersion, "/"); ok {
		return group, version
	}
	return "", apiVersion
}

// Lookup reads a nested field, e.g. Lookup("spec", "containers").
func (o Object) Lookup(path ...string) any {
	var cur any = map[string]any(o)
	for _, p := range path {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = m[p]
	}
	return cur
}

// PrinterColumn is a CRD's additional printer column.
type PrinterColumn struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	JSONPath string `json:"jsonPath"`
	Priority int    `json:"priority,omitempty"`
}

// ResourceType is a discovered API resource, as `kubectl api-resources` lists it.
type ResourceType struct {
	Group          string          `json:"group"`
	Version        string          `json:"version"`
	Resource       string          `json:"resource"`
	Kind           string          `json:"kind"`
	Namespaced     bool            `json:"namespaced"`
	ShortNames     []string        `json:"shortNames,omitempty"`
	Categories     []string        `json:"categories,omitempty"`
	PrinterColumns []PrinterColumn `json:"printerColumns,omitempty"`
	// Builtin is true for types served by Kubernetes itself rather than a CRD.
	Builtin bool `json:"builtin"`
}

// TypeRef identifies a resource type in a cluster. In a list, Cluster may be a
// glob (`prod-*`) or `*` to fan out.
type TypeRef struct {
	Cluster  string
	Group    string
	Version  string
	Resource string
}

// ListQuery lists objects of a type, optionally in one namespace and by labels.
type ListQuery struct {
	TypeRef
	Namespace     string
	LabelSelector string
	// Name lists only the object of this name: of a type where several may
	// share one, which a get can't tell apart (OLM's PackageManifests, one per
	// catalog).
	Name string
	// MetadataOnly asks for each object's metadata and its row's cells, never
	// the rest: how the UI lists and shows a Secret, whose values it reads
	// only to show its YAML or edit it.
	MetadataOnly bool
}

// ObjectRef identifies one object. Namespace is empty for cluster-scoped types.
type ObjectRef struct {
	TypeRef
	Namespace string
	Name      string
	// MetadataOnly gets its metadata and its row's cells, as ListQuery's does.
	// Only Get reads it.
	MetadataOnly bool
}

// ClusterError is a cluster that failed during a fan-out list.
type ClusterError struct {
	Cluster string `json:"cluster"`
	Status  int    `json:"status"`
	Reason  string `json:"reason"`
	Message string `json:"message"`
}

// TableColumn is a column of a type's table, as its API server defines it for
// `kubectl get`: what Kubernetes prints for its own types, and a CRD's
// additional printer columns. Priority above 0 shows with `-o wide` only.
type TableColumn struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Format      string `json:"format,omitempty"`
	Description string `json:"description,omitempty"`
	Priority    int    `json:"priority,omitempty"`
}

// MergeColumns adds to cols the columns of more it doesn't have yet, by name:
// clusters of different versions print a type with different columns.
func MergeColumns(cols, more []TableColumn) []TableColumn {
	for _, c := range more {
		if !slices.ContainsFunc(cols, func(have TableColumn) bool { return have.Name == c.Name }) {
			cols = append(cols, c)
		}
	}
	return cols
}

// ObjectList is one cluster's answer to a list: its objects, the columns of
// the table they were printed in (each object's row in its CellsField), and
// the resourceVersion a watch starts from to see every change after them.
type ObjectList struct {
	Items           []Object
	Columns         []TableColumn
	ResourceVersion string
}

// ListResult is a list, partial when Errors is non-empty. ResourceVersions
// holds the list's resourceVersion in each cluster that answered.
type ListResult struct {
	Items            []Object          `json:"items"`
	Columns          []TableColumn     `json:"columns"`
	Errors           []ClusterError    `json:"errors"`
	ResourceVersions map[string]string `json:"resourceVersions"`
}
