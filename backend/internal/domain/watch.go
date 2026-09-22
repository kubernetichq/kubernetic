package domain

// Watch event types, as the Kubernetes API names them.
const (
	Added    = "ADDED"
	Modified = "MODIFIED"
	Deleted  = "DELETED"
	// Bookmark carries no object, only how far the watch has come: the
	// resourceVersion to resume from.
	Bookmark = "BOOKMARK"
)

// WatchQuery watches what a list returned, from the resourceVersion it
// returned in each cluster. Name narrows it to one object.
type WatchQuery struct {
	ListQuery
	Name string
	// ResourceVersions is where to start in each cluster. Only these clusters
	// are watched; an empty version starts from now, replaying every object
	// as ADDED.
	ResourceVersions map[string]string
}

// WatchEvent is one change in one cluster.
type WatchEvent struct {
	Type    string
	Cluster string
	// Object is the object after the change; for DELETED, its last state. Nil for a bookmark.
	Object Object
	// ResourceVersion is how far the watch has come in Cluster.
	ResourceVersion string
}
