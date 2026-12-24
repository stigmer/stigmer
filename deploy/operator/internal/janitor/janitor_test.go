// Pins what the janitor makes of the objects it finds, against a fake
// cluster: the controller suite's real API server runs no garbage collector
// and no namespace controller, so nothing there is ever finished.
//
// The heart of it is telling two things apart that look the same from a
// distance. Just after the last Stigmer is deleted its database is still
// shutting down, and the database operator must outlive it: that is Leaving,
// and it ends by itself. Another team's database on the same database
// operator is KeptInUse, and may never end. A verdict of the second kind for
// the first would call a cleanup finished that has minutes to go.

package janitor

import (
	"context"
	"errors"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	clientgoscheme "k8s.io/client-go/kubernetes/scheme"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/render"
	"github.com/stigmer/stigmer/deploy/operator/internal/substrate"
)

const (
	cloudNativePG = "CloudNativePG"
	backupPlugin  = "the Barman Cloud backup plugin"
	objectStores  = "objectstores.barmancloud.cnpg.io"
)

func testScheme(t *testing.T) *runtime.Scheme {
	t.Helper()
	scheme := runtime.NewScheme()
	for _, add := range []func(*runtime.Scheme) error{clientgoscheme.AddToScheme, stigmerv1.AddToScheme} {
		if err := add(scheme); err != nil {
			t.Fatal(err)
		}
	}
	// The kinds prerequisites declare, stored as they are written here. Left
	// to the fake, a list of metadata registers itself as the stored type
	// and cannot hold them.
	for _, p := range prerequisites() {
		for _, gvk := range p.instances {
			scheme.AddKnownTypeWithName(gvk, &unstructured.Unstructured{})
			scheme.AddKnownTypeWithName(gvk.GroupVersion().WithKind(gvk.Kind+"List"), &unstructured.UnstructuredList{})
		}
	}
	return scheme
}

func fakeCluster(t *testing.T, funcs interceptor.Funcs, objs ...client.Object) client.Client {
	t.Helper()
	return fake.NewClientBuilder().WithScheme(testScheme(t)).
		WithStatusSubresource(&appsv1.Deployment{}).
		WithObjects(objs...).WithInterceptorFuncs(funcs).Build()
}

// definition is a prerequisite's definition, carrying the operator's stamp.
func definition(name string) client.Object {
	u := &unstructured.Unstructured{}
	u.SetAPIVersion("apiextensions.k8s.io/v1")
	u.SetKind("CustomResourceDefinition")
	u.SetName(name)
	u.SetLabels(map[string]string{render.ManagedByLabel: render.ManagedByValue})
	return u
}

func object(apiVersion, kind, namespace, name string, with ...func(client.Object)) client.Object {
	u := &unstructured.Unstructured{}
	u.SetAPIVersion(apiVersion)
	u.SetKind(kind)
	u.SetNamespace(namespace)
	u.SetName(name)
	for _, f := range with {
		f(u)
	}
	return u
}

func cluster(namespace, name string, with ...func(client.Object)) client.Object {
	return object("postgresql.cnpg.io/v1", "Cluster", namespace, name, with...)
}

// databasePod is a pod of the named Cluster, as CloudNativePG makes it.
func databasePod(namespace, name, of string, with ...func(client.Object)) client.Object {
	pod := &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Namespace: namespace, Name: name, Labels: map[string]string{cnpgInstanceLabel: of}}}
	for _, f := range with {
		f(pod)
	}
	return pod
}

func ownedBy(apiVersion, kind, name string) func(client.Object) {
	return func(o client.Object) {
		o.SetOwnerReferences([]metav1.OwnerReference{{APIVersion: apiVersion, Kind: kind, Name: name, UID: "uid"}})
	}
}

func labelled(key, value string) func(client.Object) {
	return func(o client.Object) {
		labels := o.GetLabels()
		labels[key] = value
		o.SetLabels(labels)
	}
}

var (
	ownedByStigmer = ownedBy("stigmer.ai/v1", "Stigmer", "stigmer")
	ownedByCluster = ownedBy("postgresql.cnpg.io/v1", "Cluster", "its-cluster")
)

// beingDeleted marks an object deleted and held by a finalizer.
func beingDeleted(o client.Object) {
	now := metav1.Now()
	o.SetDeletionTimestamp(&now)
	o.SetFinalizers([]string{"example.com/held"})
}

func verdictOn(t *testing.T, c Client, name string) Outcome {
	t.Helper()
	_, outcomes, err := Sweep(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range outcomes {
		if o.Name == name {
			return o
		}
	}
	t.Fatalf("no verdict on %s in %+v", name, outcomes)
	return Outcome{}
}

func TestWhatIsLeavingIsToldFromWhatStays(t *testing.T) {
	// Only the prerequisite asked about is installed, so a sweep always
	// reaches it.
	definitions := map[string]string{cloudNativePG: render.CNPGClusterCRD, backupPlugin: objectStores}
	for _, tc := range []struct {
		name string
		objs []client.Object
		// on is the prerequisite asked about.
		on      string
		verdict Verdict
		detail  string
	}{
		{
			name:    "the last Stigmer's database, not yet deleted by garbage collection",
			objs:    []client.Object{cluster("stigmer", "stigmer-postgres", ownedByStigmer)},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for Cluster stigmer/stigmer-postgres to go",
		},
		{
			name:    "another team's database",
			objs:    []client.Object{cluster("data", "orders")},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "Cluster data/orders uses it",
		},
		{
			name:    "a database owned by something that is not a Stigmer",
			objs:    []client.Object{cluster("data", "orders", ownedBy("example.com/v1", "Stigmer", "theirs"))},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "Cluster data/orders uses it",
		},
		{
			name:    "another team's database that is being deleted",
			objs:    []client.Object{cluster("data", "orders", beingDeleted)},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for Cluster data/orders to go",
		},
		{
			name:    "ours listed after another team's",
			objs:    []client.Object{cluster("data", "orders"), cluster("stigmer", "stigmer-postgres", ownedByStigmer)},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for Cluster stigmer/stigmer-postgres to go",
		},
		{
			name:    "ours listed before another team's",
			objs:    []client.Object{cluster("a-stigmer", "stigmer-postgres", ownedByStigmer), cluster("data", "orders")},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for Cluster a-stigmer/stigmer-postgres to go",
		},
		{
			name:    "several of another team's are counted, not listed",
			objs:    []client.Object{cluster("data", "orders"), cluster("data", "users"), cluster("web", "cms")},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "Cluster data/orders uses it, and 2 more",
		},
		{
			name: "our database's pod still shutting down beside another team's database",
			objs: []client.Object{
				cluster("data", "orders"), databasePod("data", "orders-1", "orders", ownedByCluster),
				databasePod("stigmer", "stigmer-postgres-1", "stigmer-postgres", ownedByCluster, beingDeleted),
			},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for pod stigmer/stigmer-postgres-1 to go",
		},
		{
			name:    "a pod whose Cluster is gone, before garbage collection reaches it",
			objs:    []client.Object{databasePod("stigmer", "stigmer-postgres-1", "stigmer-postgres", ownedByCluster)},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for pod stigmer/stigmer-postgres-1 to go",
		},
		{
			name: "a Cluster of the same name in another namespace does not keep our pod",
			objs: []client.Object{
				cluster("data", "stigmer-postgres"),
				databasePod("stigmer", "stigmer-postgres-1", "stigmer-postgres", ownedByCluster),
			},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for pod stigmer/stigmer-postgres-1 to go",
		},
		{
			name:    "a database kept on purpose: its Cluster deleted, its pods orphaned",
			objs:    []client.Object{databasePod("data", "orders-1", "orders")},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "pod data/orders-1 uses it",
		},
		{
			name: "a pod of CloudNativePG's own Job, its Cluster gone",
			objs: []client.Object{databasePod("stigmer", "stigmer-postgres-1-initdb", "stigmer-postgres", ownedBy("batch/v1", "Job", "stigmer-postgres-1-initdb"),
				labelled(cnpgJobRoleLabel, "initdb"))},
			on:      cloudNativePG,
			verdict: Leaving,
			detail:  "for pod stigmer/stigmer-postgres-1-initdb to go",
		},
		{
			name: "a connection pooler left in front of a deleted database",
			objs: []client.Object{databasePod("data", "orders-pooler-1", "orders", ownedBy("apps/v1", "ReplicaSet", "orders-pooler"),
				labelled("cnpg.io/podRole", "pooler"))},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "pod data/orders-pooler-1 uses it",
		},
		{
			name:    "another team's own Job that carries the database's label",
			objs:    []client.Object{databasePod("data", "orders-dump-1", "orders", ownedBy("batch/v1", "Job", "orders-dump"))},
			on:      cloudNativePG,
			verdict: KeptInUse,
			detail:  "pod data/orders-dump-1 uses it",
		},
		{
			name: "a pooler that is being deleted",
			objs: []client.Object{databasePod("data", "orders-pooler-1", "orders", ownedBy("apps/v1", "ReplicaSet", "orders-pooler"), beingDeleted)},
			on:   cloudNativePG, verdict: Leaving, detail: "for pod data/orders-pooler-1 to go",
		},
		{
			name:    "the plugin, while our database that archives through it is leaving",
			objs:    []client.Object{cluster("stigmer", "stigmer-postgres", ownedByStigmer), databasePod("stigmer", "stigmer-postgres-1", "stigmer-postgres", ownedByCluster)},
			on:      backupPlugin,
			verdict: Leaving,
			detail:  "for pod stigmer/stigmer-postgres-1 to go",
		},
		{
			name:    "the plugin, while our ObjectStore waits for garbage collection",
			objs:    []client.Object{object("barmancloud.cnpg.io/v1", "ObjectStore", "stigmer", "stigmer-backups", ownedByStigmer)},
			on:      backupPlugin,
			verdict: Leaving,
			detail:  "for ObjectStore stigmer/stigmer-backups to go",
		},
		{
			name:    "the plugin, beside another team's database that uses no bucket",
			objs:    []client.Object{cluster("data", "orders"), databasePod("data", "orders-1", "orders", ownedByCluster)},
			on:      backupPlugin,
			verdict: KeptInUse,
			detail:  "pod data/orders-1 uses it",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := fakeCluster(t, interceptor.Funcs{}, append(tc.objs, definition(definitions[tc.on]))...)
			if o := verdictOn(t, c, tc.on); o.Verdict != tc.verdict || o.Detail != tc.detail {
				t.Errorf("%s: %s (%s), want %s (%s)", tc.on, o.Verdict, o.Detail, tc.verdict, tc.detail)
			}
		})
	}
}

// TestClustersWithoutTheirDefinitionCountAsNone pins both shapes the error
// takes once CloudNativePG's definition is gone. A sweep that failed on them
// would never finish the plugin, whose last pod it was judging.
func TestClustersWithoutTheirDefinitionCountAsNone(t *testing.T) {
	gk := schema.GroupKind{Group: "postgresql.cnpg.io", Kind: "Cluster"}
	for name, gone := range map[string]error{
		"no such kind": &meta.NoKindMatchError{GroupKind: gk, SearchedVersions: []string{"v1"}},
		"not found":    apierrors.NewNotFound(schema.GroupResource{Group: gk.Group, Resource: "clusters"}, ""),
	} {
		t.Run(name, func(t *testing.T) {
			c := fakeCluster(t, clustersFailWith(gone), databasePod("stigmer", "stigmer-postgres-1", "stigmer-postgres", ownedByCluster))
			if o := verdictOn(t, c, cloudNativePG); o.Verdict != Leaving {
				t.Errorf("a pod whose Cluster cannot exist: %+v", o)
			}
		})
	}

	// The definition is there and its kind cannot be read: Clusters may
	// exist, so the definition is not deleted from under them.
	t.Run("beside the definition it fails the sweep", func(t *testing.T) {
		gone := apierrors.NewNotFound(schema.GroupResource{Group: gk.Group, Resource: "clusters"}, "")
		c := fakeCluster(t, clustersFailWith(gone), definition(render.CNPGClusterCRD))
		if _, _, err := Sweep(context.Background(), c); err == nil {
			t.Error("the sweep took Clusters it could not read for none")
		}
		if err := c.Get(context.Background(), client.ObjectKey{Name: render.CNPGClusterCRD}, definition(render.CNPGClusterCRD)); err != nil {
			t.Errorf("CloudNativePG's definition went: %v", err)
		}
	})

	t.Run("any other error fails the sweep", func(t *testing.T) {
		c := fakeCluster(t, clustersFailWith(errors.New("etcd is away")), databasePod("data", "orders-1", "orders", ownedByCluster))
		if _, _, err := Sweep(context.Background(), c); err == nil || !strings.Contains(err.Error(), "etcd is away") {
			t.Errorf("err = %v", err)
		}
	})
}

func clustersFailWith(err error) interceptor.Funcs {
	return interceptor.Funcs{List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
		if list.GetObjectKind().GroupVersionKind().Kind == "ClusterList" {
			return err
		}
		return c.List(ctx, list, opts...)
	}}
}

// A Substrate the operator installed at an earlier release still holds what
// that release made and the embedded one dropped, stamped: the sweep takes it
// with the rest, and Substrate counts as removed only once it is gone, so the
// operator never says it can be uninstalled over it.
func TestWhatAnEarlierReleaseInstalledGoesWithSubstrate(t *testing.T) {
	const dropped = "csidriverconfigs.ate.dev"
	c := fakeCluster(t, interceptor.Funcs{}, definition(substrate.WorkerPoolCRD), definition(dropped))
	var o Outcome
	for range 3 {
		if o = verdictOn(t, c, "Agent Substrate"); o.Verdict == Removed {
			break
		}
	}
	if o.Verdict != Removed {
		t.Fatalf("Substrate after three sweeps: %+v", o)
	}
	if err := c.Get(context.Background(), client.ObjectKey{Name: dropped}, definition(dropped)); !apierrors.IsNotFound(err) {
		t.Errorf("v1.0's %s outlived the sweep: %v", dropped, err)
	}
}
