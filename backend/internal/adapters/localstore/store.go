// Package localstore holds the IDP's own objects in a folder on this machine,
// for running the IDP on your own machine with nothing installed on a cluster.
package localstore

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"k8s.io/apimachinery/pkg/labels"
	"sigs.k8s.io/yaml"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// eventLog is how many changes a watch can resume across.
const eventLog = 1024

// Store serves the IDP's types as an API server serves them (versions,
// conflicts, watches), from one YAML file an object: <dir>/<resource>/<name>.yaml.
// It is yours alone: whoever runs the IDP reads and writes all of it.
//
// A file holds what was saved: an object's spec and metadata. Its status is
// what controllers last found, kept in memory only. Defaults are objects
// served while no file has their name, such as the `Cluster` of a kubeconfig
// context: saving one writes its file, deleting that brings the default back,
// and a default itself can't be deleted.
//
// Files are read once, when the store opens: an edit by hand shows after a
// restart.
type Store struct {
	dir   string
	types map[string]domain.ResourceType
	// resources are the types' resources, by kind.
	resources map[string]string
	defaults  map[string]map[string]domain.Object
	now       func() time.Time

	mu      sync.Mutex
	objects map[string]map[string]*entry
	// rv is the version of the last change. It starts at the clock, so a
	// version from before a restart is never taken for a current one.
	rv int64
	// events are the last changes, oldest first; floor is the version before them.
	events []event
	floor  int64
	// changed is closed, and replaced, on every change.
	changed chan struct{}
}

type entry struct {
	obj domain.Object
	// saved is whether a file holds it; else it is a default.
	saved bool
}

type event struct {
	rv       int64
	kind     string
	resource string
	// old is the object before the change; nil when it was added.
	old, obj domain.Object
}

// Open reads the store at dir, creating it when it isn't there. It serves
// types, and defaults (by resource) where no file has their name.
func Open(dir string, types []domain.ResourceType, defaults map[string][]domain.Object) (*Store, error) {
	s := &Store{
		dir: dir, types: map[string]domain.ResourceType{}, resources: map[string]string{},
		defaults: map[string]map[string]domain.Object{}, objects: map[string]map[string]*entry{},
		now: time.Now, changed: make(chan struct{}),
	}
	s.rv = s.now().UnixMilli()
	s.floor = s.rv
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("local store: %w", err)
	}
	if err := moveRenamed(dir); err != nil {
		return nil, fmt.Errorf("local store: %w", err)
	}
	for _, t := range types {
		s.types[t.Resource] = t
		s.resources[t.Kind] = t.Resource
		s.objects[t.Resource] = map[string]*entry{}
		s.defaults[t.Resource] = map[string]domain.Object{}
		for _, d := range defaults[t.Resource] {
			o := s.stamp(copyOf(d), t, nil)
			s.defaults[t.Resource][o.Name()] = o
			s.objects[t.Resource][o.Name()] = &entry{obj: o}
		}
		files, err := filepath.Glob(filepath.Join(dir, t.Resource, "*.yaml"))
		if err != nil {
			return nil, fmt.Errorf("local store: %w", err)
		}
		for _, f := range files {
			o, err := s.read(f, t)
			if err != nil {
				return nil, fmt.Errorf("local store: %s: %w", f, err)
			}
			s.objects[t.Resource][o.Name()] = &entry{obj: o, saved: true}
		}
	}
	return s, nil
}

// renamed are the folders of types an older version named otherwise, by the
// folder and kind they are now: ResourceViews and ResourceForms are Views
// and Forms.
var renamed = map[string]struct{ resource, kind string }{
	"resourceviews": {"views", "View"},
	"resourceforms": {"forms", "Form"},
}

// moveRenamed moves the files of a renamed type to its new folder, as its new
// kind, then removes the old folder. A file the new folder already has by
// that name is kept, and the old one dropped.
func moveRenamed(dir string) error {
	for from, to := range renamed {
		files, err := filepath.Glob(filepath.Join(dir, from, "*.yaml"))
		if err != nil {
			return err
		}
		if len(files) > 0 {
			if err := os.MkdirAll(filepath.Join(dir, to.resource), 0o700); err != nil {
				return err
			}
		}
		for _, f := range files {
			dst := filepath.Join(dir, to.resource, filepath.Base(f))
			if _, err := os.Stat(dst); err == nil {
				continue
			}
			raw, err := os.ReadFile(f)
			if err != nil {
				return err
			}
			var o domain.Object
			if err := yaml.Unmarshal(raw, &o); err != nil {
				return fmt.Errorf("%s: %w", f, err)
			}
			o["kind"] = to.kind
			out, err := yaml.Marshal(o)
			if err != nil {
				return err
			}
			if err := os.WriteFile(dst, out, 0o600); err != nil {
				return err
			}
		}
		if err := os.RemoveAll(filepath.Join(dir, from)); err != nil {
			return err
		}
	}
	return nil
}

// Dir is the folder the store keeps its files in.
func (s *Store) Dir() string { return s.dir }

// Serves tells whether the store holds objects of group: the IDP's own.
func (s *Store) Serves(group string) bool { return group == domain.IDPGroup }

var nameRE = regexp.MustCompile(`^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$`)

// read is the object a file holds, which must be of type t and named as the file.
func (s *Store) read(file string, t domain.ResourceType) (domain.Object, error) {
	raw, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	var o domain.Object
	if err := yaml.Unmarshal(raw, &o); err != nil {
		return nil, err
	}
	if want := t.Group + "/" + t.Version; o.APIVersion() != want || o.Kind() != t.Kind {
		return nil, fmt.Errorf("want a %s %s, got %s %s", want, t.Kind, o.APIVersion(), o.Kind())
	}
	if name, err := url.PathUnescape(strings.TrimSuffix(filepath.Base(file), ".yaml")); err != nil || o.Name() != name {
		return nil, fmt.Errorf("metadata.name is %q, want the file's name %q", o.Name(), name)
	}
	delete(o, "status")
	var created *time.Time
	if info, err := os.Stat(file); err == nil {
		at := info.ModTime()
		created = &at
	}
	return s.stamp(o, t, created), nil
}

// stamp completes o's metadata as a new object's: what a file written by
// hand leaves out, and the version it is at. created is when, if not now.
func (s *Store) stamp(o domain.Object, t domain.ResourceType, created *time.Time) domain.Object {
	o["apiVersion"], o["kind"] = t.Group+"/"+t.Version, t.Kind
	meta := metadata(o)
	if _, ok := meta["uid"].(string); !ok {
		meta["uid"] = newUID()
	}
	if _, ok := meta["creationTimestamp"].(string); !ok {
		at := s.now()
		if created != nil {
			at = *created
		}
		meta["creationTimestamp"] = at.UTC().Format(time.RFC3339)
	}
	if _, ok := meta["generation"].(float64); !ok {
		meta["generation"] = float64(1)
	}
	delete(meta, "namespace")
	delete(meta, "managedFields")
	s.rv++
	meta["resourceVersion"] = strconv.FormatInt(s.rv, 10)
	return o
}

// write saves o's file: what was saved of it, without its status or version.
func (s *Store) write(resource string, o domain.Object) error {
	out := copyOf(o)
	delete(out, "status")
	delete(metadata(out), "resourceVersion")
	raw, err := yaml.Marshal(out)
	if err != nil {
		return err
	}
	dir := filepath.Join(s.dir, resource)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(raw); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.file(resource, o.Name()))
}

func (s *Store) file(resource, name string) string {
	return filepath.Join(s.dir, resource, fileName(name)+".yaml")
}

// fileName is the name of the file that holds the object named name. One
// named as an object made here must be is that name. Any other is a default
// named by what it stands for, such as a kubeconfig context, whose name may
// be anything ("default/api-crc-testing:6443/kube:admin", as `oc login`
// names one): every byte but a lowercase letter, a digit, '-' and a '.' not
// leading is escaped as %XX, so it is one file wherever it is kept (no '/',
// no ':' on a Windows drive, nothing told apart by case alone).
func fileName(name string) string {
	if nameRE.MatchString(name) {
		return name
	}
	var b strings.Builder
	for i := 0; i < len(name); i++ {
		c := name[i]
		if c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '.' && i > 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// typeOf is the type of resource, a 404 when the store doesn't serve it.
func (s *Store) typeOf(resource string) (domain.ResourceType, error) {
	t, ok := s.types[resource]
	if !ok {
		return t, domain.NotFound(`the local store doesn't have a resource type "%s.%s"`, resource, domain.IDPGroup)
	}
	return t, nil
}

// typeOfObject is the type obj is of, by its apiVersion and kind.
func (s *Store) typeOfObject(obj domain.Object) (domain.ResourceType, error) {
	t, ok := s.types[s.resources[obj.Kind()]]
	if !ok || obj.APIVersion() != t.Group+"/"+t.Version {
		return t, domain.NotFound(`no matches for kind "%s" in version "%s" in the local store`, obj.Kind(), obj.APIVersion())
	}
	return t, nil
}

func (s *Store) notFound(t domain.ResourceType, name string) error {
	return domain.NotFound(`%s.%s "%s" not found`, t.Resource, t.Group, name)
}

// record notes a change at the version s.rv has reached, and wakes the watches.
func (s *Store) record(kind, resource string, old, obj domain.Object) {
	s.events = append(s.events, event{rv: s.rv, kind: kind, resource: resource, old: old, obj: obj})
	if over := len(s.events) - eventLog; over > 0 {
		s.floor = s.events[over-1].rv
		s.events = slices.Delete(s.events, 0, over)
	}
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *Store) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	if _, err := s.typeOf(q.Resource); err != nil {
		return domain.ObjectList{}, err
	}
	sel, err := labels.Parse(q.LabelSelector)
	if err != nil {
		return domain.ObjectList{}, domain.BadRequest("labelSelector: %v", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	items := []domain.Object{}
	for _, e := range s.objects[q.Resource] {
		if matches(sel, e.obj) {
			items = append(items, copyOf(e.obj))
		}
	}
	slices.SortFunc(items, func(a, b domain.Object) int { return strings.Compare(a.Name(), b.Name()) })
	return domain.ObjectList{Items: items, ResourceVersion: strconv.FormatInt(s.rv, 10)}, nil
}

func (s *Store) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	t, err := s.typeOf(ref.Resource)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.objects[ref.Resource][ref.Name]
	if !ok {
		return nil, s.notFound(t, ref.Name)
	}
	return copyOf(e.obj), nil
}

// Create saves a new object. One named as a default takes its place.
func (s *Store) Create(_ context.Context, obj domain.Object) (domain.Object, error) {
	t, err := s.typeOfObject(obj)
	if err != nil {
		return nil, err
	}
	o := copyOf(obj)
	meta := metadata(o)
	if o.Name() == "" {
		prefix, _ := meta["generateName"].(string)
		if prefix == "" {
			prefix = strings.ToLower(t.Kind) + "-"
		}
		meta["name"] = prefix + newUID()[:5]
	}
	if !nameRE.MatchString(o.Name()) || len(o.Name()) > 253 {
		return nil, domain.Invalid(`%s "%s" is invalid: metadata.name: a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character`, t.Kind, o.Name())
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, exists := s.objects[t.Resource][o.Name()]
	if exists && prev.saved {
		return nil, domain.AlreadyExists(`%s.%s "%s" already exists`, t.Resource, t.Group, o.Name())
	}
	for _, k := range []string{"uid", "creationTimestamp", "generation", "generateName"} {
		delete(meta, k)
	}
	delete(o, "status")
	if exists {
		return s.save(t, prev, o)
	}
	o = s.stamp(o, t, nil)
	if err := s.write(t.Resource, o); err != nil {
		return nil, fmt.Errorf("local store: %w", err)
	}
	s.objects[t.Resource][o.Name()] = &entry{obj: o, saved: true}
	s.record(domain.Added, t.Resource, nil, o)
	return copyOf(o), nil
}

// Update replaces an object, unless it changed since obj's resourceVersion.
func (s *Store) Update(_ context.Context, obj domain.Object) (domain.Object, error) {
	return s.replace(obj, false)
}

// Apply creates or replaces an object as obj has it, whatever changed since:
// the store keeps no field owners, so what obj leaves out is gone.
func (s *Store) Apply(ctx context.Context, obj domain.Object) (domain.Object, error) {
	return s.replace(obj, true)
}

func (s *Store) replace(obj domain.Object, force bool) (domain.Object, error) {
	t, err := s.typeOfObject(obj)
	if err != nil {
		return nil, err
	}
	if obj.Name() == "" {
		return nil, domain.Invalid("%s is invalid: metadata.name: Required value: name is required", t.Kind)
	}
	s.mu.Lock()
	prev, ok := s.objects[t.Resource][obj.Name()]
	if !ok {
		s.mu.Unlock()
		if force {
			return s.Create(context.Background(), obj)
		}
		return nil, s.notFound(t, obj.Name())
	}
	defer s.mu.Unlock()
	if rv, _ := obj.Metadata()["resourceVersion"].(string); !force && rv != "" && rv != prev.obj.Metadata()["resourceVersion"] {
		return nil, domain.Conflict(`Operation cannot be fulfilled on %s.%s "%s": the object has been modified; please apply your changes to the latest version and try again`, t.Resource, t.Group, obj.Name())
	}
	return s.save(t, prev, copyOf(obj))
}

// save puts next in the place of prev, keeping what a write can't change: who
// it is and its status. Its generation moves on when anything but its
// metadata changed. Called with s.mu held.
func (s *Store) save(t domain.ResourceType, prev *entry, next domain.Object) (domain.Object, error) {
	old := prev.obj
	meta, oldMeta := metadata(next), old.Metadata()
	for _, k := range []string{"name", "uid", "creationTimestamp", "generation"} {
		meta[k] = oldMeta[k]
	}
	delete(next, "status")
	if !reflect.DeepEqual(body(old), body(next)) {
		gen, _ := oldMeta["generation"].(float64)
		meta["generation"] = gen + 1
	}
	if st, ok := old["status"]; ok {
		next["status"] = st
	}
	next = s.stamp(next, t, nil)
	if err := s.write(t.Resource, next); err != nil {
		return nil, fmt.Errorf("local store: %w", err)
	}
	s.objects[t.Resource][next.Name()] = &entry{obj: next, saved: true}
	s.record(domain.Modified, t.Resource, old, next)
	return copyOf(next), nil
}

// Patch merge-patches an object.
func (s *Store) Patch(_ context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	t, err := s.typeOf(ref.Resource)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, ok := s.objects[ref.Resource][ref.Name]
	if !ok {
		return nil, s.notFound(t, ref.Name)
	}
	next, _ := mergePatch(map[string]any(copyOf(prev.obj)), copyOf(patch)).(map[string]any)
	return s.save(t, prev, next)
}

// PatchStatus merge-patches an object's status, which no file keeps.
func (s *Store) PatchStatus(_ context.Context, ref domain.ObjectRef, status map[string]any) error {
	t, err := s.typeOf(ref.Resource)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, ok := s.objects[ref.Resource][ref.Name]
	if !ok {
		return s.notFound(t, ref.Name)
	}
	next := copyOf(prev.obj)
	next["status"] = mergePatch(next["status"], map[string]any(copyOf(status)))
	s.rv++
	metadata(next)["resourceVersion"] = strconv.FormatInt(s.rv, 10)
	s.objects[ref.Resource][ref.Name] = &entry{obj: next, saved: prev.saved}
	s.record(domain.Modified, ref.Resource, prev.obj, next)
	return nil
}

// Delete removes an object's file. A default named like it is back in its
// place; a default itself stays.
func (s *Store) Delete(_ context.Context, ref domain.ObjectRef) error {
	t, err := s.typeOf(ref.Resource)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, ok := s.objects[ref.Resource][ref.Name]
	if !ok {
		return s.notFound(t, ref.Name)
	}
	if !prev.saved {
		return domain.MethodNotAllowed("%s %q is not saved in the local store, so there is nothing to delete: it is there for as long as what it stands for is (a Cluster: its kubeconfig context; a Page, view, form, Profile or Theme: its hub, in store.hubs).", t.Kind, ref.Name)
	}
	if err := os.Remove(s.file(ref.Resource, ref.Name)); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("local store: %w", err)
	}
	if d, ok := s.defaults[ref.Resource][ref.Name]; ok {
		back := copyOf(d)
		// What was last found of it still holds.
		if st, ok := prev.obj["status"]; ok {
			back["status"] = st
		}
		s.rv++
		metadata(back)["resourceVersion"] = strconv.FormatInt(s.rv, 10)
		s.objects[ref.Resource][ref.Name] = &entry{obj: back}
		s.record(domain.Modified, ref.Resource, prev.obj, back)
		return nil
	}
	delete(s.objects[ref.Resource], ref.Name)
	s.rv++
	gone := copyOf(prev.obj)
	metadata(gone)["resourceVersion"] = strconv.FormatInt(s.rv, 10)
	s.record(domain.Deleted, ref.Resource, prev.obj, gone)
	return nil
}

// SetDefaults puts objs in the place of resource's defaults, as Open took
// them, when what they stand for changed (a kubeconfig context added, edited
// or removed). A default no file has the name of is added, changed or
// removed, keeping what was last found of it (its status); one a file holds
// stays as the file has it, and is what deleting the file brings back.
func (s *Store) SetDefaults(resource string, objs []domain.Object) error {
	t, err := s.typeOf(resource)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	defaults := s.defaults[resource]
	next := make(map[string]domain.Object, len(objs))
	for _, o := range objs {
		next[o.Name()] = o
	}
	for name := range defaults {
		if _, ok := next[name]; ok {
			continue
		}
		delete(defaults, name)
		prev, ok := s.objects[resource][name]
		if !ok || prev.saved {
			continue
		}
		delete(s.objects[resource], name)
		s.rv++
		gone := copyOf(prev.obj)
		metadata(gone)["resourceVersion"] = strconv.FormatInt(s.rv, 10)
		s.record(domain.Deleted, resource, prev.obj, gone)
	}
	for name, o := range next {
		d := copyOf(o)
		old, had := defaults[name]
		if had {
			if reflect.DeepEqual(body(old), body(d)) {
				continue
			}
			// The same object, changed: who it is stays.
			meta, oldMeta := metadata(d), old.Metadata()
			for _, k := range []string{"uid", "creationTimestamp"} {
				meta[k] = oldMeta[k]
			}
			gen, _ := oldMeta["generation"].(float64)
			meta["generation"] = gen + 1
		}
		d = s.stamp(d, t, nil)
		defaults[name] = d
		prev, ok := s.objects[resource][name]
		if ok && prev.saved {
			continue
		}
		obj, kind := copyOf(d), domain.Added
		var was domain.Object
		if ok {
			kind, was = domain.Modified, prev.obj
			if st, ok := prev.obj["status"]; ok {
				obj["status"] = st
			}
		}
		s.objects[resource][name] = &entry{obj: obj}
		s.record(kind, resource, was, obj)
	}
	return nil
}

// Watch streams the changes after resourceVersion to fn until ctx ends, a 410
// when the store no longer remembers that far back (or never was there: a
// version from before a restart).
func (s *Store) Watch(ctx context.Context, q domain.ListQuery, name, resourceVersion string, fn func(domain.WatchEvent)) error {
	if _, err := s.typeOf(q.Resource); err != nil {
		return err
	}
	sel, err := labels.Parse(q.LabelSelector)
	if err != nil {
		return domain.BadRequest("labelSelector: %v", err)
	}
	s.mu.Lock()
	last := s.rv
	s.mu.Unlock()
	if resourceVersion != "" && resourceVersion != "0" {
		if last, err = strconv.ParseInt(resourceVersion, 10, 64); err != nil {
			return domain.BadRequest("resourceVersion %q is not one the local store gave", resourceVersion)
		}
	}
	shows := func(o domain.Object) bool {
		return o != nil && (name == "" || o.Name() == name) && matches(sel, o)
	}
	for {
		s.mu.Lock()
		if last < s.floor || last > s.rv {
			s.mu.Unlock()
			return domain.Expired("too old resource version: %d (the local store is at %d)", last, s.rv)
		}
		var next []event
		for _, e := range s.events {
			if e.rv > last && e.resource == q.Resource {
				next = append(next, e)
			}
		}
		last = s.rv
		changed := s.changed
		s.mu.Unlock()

		for _, e := range next {
			kind := e.kind
			// A change of labels moves an object in or out of what a selector lists.
			switch was, is := shows(e.old), e.kind != domain.Deleted && shows(e.obj); {
			case e.kind == domain.Deleted && shows(e.obj):
			case is && !was:
				kind = domain.Added
			case was && !is:
				kind = domain.Deleted
			case !is:
				continue
			}
			fn(domain.WatchEvent{Type: kind, Object: copyOf(e.obj)})
		}
		select {
		case <-ctx.Done():
			return nil
		case <-changed:
		}
	}
}

func matches(sel labels.Selector, o domain.Object) bool {
	set := labels.Set{}
	for k, v := range o.Labels() {
		if s, ok := v.(string); ok {
			set[k] = s
		}
	}
	return sel.Matches(set)
}

// metadata is o's metadata, there to be written to.
func metadata(o domain.Object) map[string]any {
	m, ok := o["metadata"].(map[string]any)
	if !ok {
		m = map[string]any{}
		o["metadata"] = m
	}
	return m
}

// body is what of o a generation counts changes to: all but metadata and status.
func body(o domain.Object) map[string]any {
	out := map[string]any{}
	for k, v := range o {
		if k != "metadata" && k != "status" {
			out[k] = v
		}
	}
	return out
}

// copyOf is a deep copy of o as JSON has it, without the fields the API adds
// for clients.
func copyOf[M ~map[string]any](o M) M {
	raw, err := json.Marshal(o)
	if err != nil {
		panic(err) // Decoded from JSON or YAML: always JSON-able.
	}
	var out M
	_ = json.Unmarshal(raw, &out)
	for k := range out {
		if domain.IsClientField(k) {
			delete(out, k)
		}
	}
	return out
}

// mergePatch applies a JSON merge patch (RFC 7386) to target.
func mergePatch(target, patch any) any {
	p, ok := patch.(map[string]any)
	if !ok {
		return patch
	}
	t, ok := target.(map[string]any)
	if !ok {
		t = map[string]any{}
	}
	for k, v := range p {
		if v == nil {
			delete(t, k)
			continue
		}
		t[k] = mergePatch(t[k], v)
	}
	return t
}

func newUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
