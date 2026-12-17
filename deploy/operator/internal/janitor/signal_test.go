// Pins the condition that says the operator can be uninstalled, as whoever
// waits on it reads it from the Deployment.
//
// A wrong True is the failure that matters: someone uninstalls on it, and
// what is left has nothing to remove it. So the two orders that could write
// one are forced here, not hoped for: a Stigmer created while a sweep is
// running, and a Stigmer deleted while the controller is still installing
// for it. A third order is forced beside them, because it broke a running
// install: a sweep that has found no Stigmer must remove nothing a walk for
// a new one installs meanwhile. The rest pins what each answer says, that a failed sweep takes a
// True away, that the operator's log is complete before the answer is given,
// and that nothing is written while nothing changed. What a real API server
// and its Deployment controller do with the condition is the controller
// suite's and the install test's to prove.

package janitor

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	logf "sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/log/zap"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/render"
	"github.com/stigmer/stigmer/deploy/operator/internal/singleton"
)

const operatorNamespace = "stigmer-system"

func operatorDeployment(namespace, name string) *appsv1.Deployment {
	return &appsv1.Deployment{ObjectMeta: metav1.ObjectMeta{
		Namespace: namespace, Name: name, Labels: map[string]string{singleton.OperatorLabel: singleton.OperatorLabelValue},
	}}
}

func aStigmer(namespace, name string, with ...func(client.Object)) *stigmerv1.Stigmer {
	st := &stigmerv1.Stigmer{ObjectMeta: metav1.ObjectMeta{Namespace: namespace, Name: name}}
	for _, f := range with {
		f(st)
	}
	return st
}

// conditionOn is the condition on a Deployment, or nil.
func conditionOn(t *testing.T, c client.Client, namespace, name string) *appsv1.DeploymentCondition {
	t.Helper()
	var d appsv1.Deployment
	if err := c.Get(context.Background(), client.ObjectKey{Namespace: namespace, Name: name}, &d); err != nil {
		t.Fatal(err)
	}
	for i := range d.Status.Conditions {
		if d.Status.Conditions[i].Type == stigmerv1.ConditionSafeToUninstall {
			return &d.Status.Conditions[i]
		}
	}
	return nil
}

func wantCondition(t *testing.T, c client.Client, status corev1.ConditionStatus, reason, message string) {
	t.Helper()
	got := conditionOn(t, c, operatorNamespace, "stigmer-operator")
	if got == nil {
		t.Fatalf("no condition, want %s %s", status, reason)
	}
	if got.Status != status || got.Reason != reason || got.Message != message {
		t.Errorf("the condition reads %s %s %q\nwant %s %s %q", got.Status, got.Reason, got.Message, status, reason, message)
	}
}

func newJanitor(c Client) *Janitor { return New(c, operatorNamespace, 15*time.Second) }

// hold begins a walk for a Stigmer that exists.
func hold(t *testing.T, j *Janitor, st *stigmerv1.Stigmer) (done func()) {
	t.Helper()
	done, exists, err := j.HoldForWalk(context.Background(), st)
	if !exists || err != nil {
		t.Errorf("the walk stopped: exists %v, %v", exists, err)
		return func() {}
	}
	return done
}

func create(t *testing.T, c client.Client, o client.Object) {
	t.Helper()
	if err := c.Create(context.Background(), o); err != nil {
		t.Fatal(err)
	}
}

func remove(t *testing.T, c client.Client, o client.Object) {
	t.Helper()
	if err := c.Delete(context.Background(), o); err != nil {
		t.Fatal(err)
	}
}

func TestWhatTheConditionSays(t *testing.T) {
	sandboxes := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "stigmer-sandboxes", Finalizers: []string{"example.com/held"}, Labels: map[string]string{
		render.ManagedByLabel: render.ManagedByValue, render.ComponentLabel: render.ComponentSandboxes,
	}}}
	for _, tc := range []struct {
		name    string
		objs    []client.Object
		listing error
		status  corev1.ConditionStatus
		reason  string
		message string
	}{
		{
			name:   "a new operator, with no Stigmer yet",
			status: corev1.ConditionTrue, reason: "NothingToCleanUp", message: "nothing the operator installed remains",
		},
		{
			name:   "a Stigmer exists",
			objs:   []client.Object{aStigmer("stigmer", "stigmer")},
			status: corev1.ConditionFalse, reason: "StigmerExists", message: "Stigmer stigmer/stigmer exists; delete it first",
		},
		{
			name:   "a Stigmer is being deleted",
			objs:   []client.Object{aStigmer("stigmer", "stigmer", beingDeleted)},
			status: corev1.ConditionFalse, reason: "StigmerExists", message: "Stigmer stigmer/stigmer is still being deleted",
		},
		{
			name:   "several Stigmers exist",
			objs:   []client.Object{aStigmer("a", "stigmer"), aStigmer("b", "stigmer"), aStigmer("c", "stigmer")},
			status: corev1.ConditionFalse, reason: "StigmerExists", message: "Stigmer a/stigmer and 2 more exist; delete them first",
		},
		{
			name:   "the sandbox namespace is going",
			objs:   []client.Object{sandboxes},
			status: corev1.ConditionFalse, reason: "CleaningUp", message: "removing sandbox namespaces: namespace stigmer-sandboxes",
		},
		{
			name:   "the database is still shutting down",
			objs:   []client.Object{definition(render.CNPGClusterCRD), cluster("stigmer", "stigmer-postgres", ownedByStigmer)},
			status: corev1.ConditionFalse, reason: "CleaningUp", message: "CloudNativePG waits for Cluster stigmer/stigmer-postgres to go",
		},
		{
			name:   "nothing uses CloudNativePG, and it is going",
			objs:   []client.Object{definition(render.CNPGClusterCRD)},
			status: corev1.ConditionFalse, reason: "CleaningUp",
			message: "removing CloudNativePG: waiting for CustomResourceDefinition clusters.postgresql.cnpg.io to go",
		},
		{
			name:   "another team uses CloudNativePG",
			objs:   []client.Object{definition(render.CNPGClusterCRD), cluster("data", "orders"), cluster("data", "users")},
			status: corev1.ConditionTrue, reason: "NothingToCleanUp", message: "CloudNativePG stays: Cluster data/orders uses it, and 1 more",
		},
		{
			name: "another team's database keeps CloudNativePG and the backup plugin",
			objs: []client.Object{
				definition(render.CNPGClusterCRD), definition(objectStores),
				cluster("data", "orders"), databasePod("data", "orders-1", "orders", ownedByCluster),
			},
			status: corev1.ConditionTrue, reason: "NothingToCleanUp",
			message: "the Barman Cloud backup plugin stays: pod data/orders-1 uses it; CloudNativePG stays: Cluster data/orders uses it",
		},
		{
			name: "another team's database stays while ours is still going",
			objs: []client.Object{
				definition(render.CNPGClusterCRD), cluster("data", "orders"), cluster("stigmer", "stigmer-postgres", ownedByStigmer),
			},
			status: corev1.ConditionFalse, reason: "CleaningUp", message: "CloudNativePG waits for Cluster stigmer/stigmer-postgres to go",
		},
		{
			name:    "the sweep failed",
			listing: errors.New("etcd is away"),
			status:  corev1.ConditionUnknown, reason: "SweepFailed",
			message: "the last sweep failed and is tried again every 15 seconds: listing Stigmers: etcd is away",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := fakeCluster(t, interceptor.Funcs{List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
				if _, ok := list.(*stigmerv1.StigmerList); ok && tc.listing != nil {
					return tc.listing
				}
				return c.List(ctx, list, opts...)
			}}, append(tc.objs, operatorDeployment(operatorNamespace, "stigmer-operator"))...)
			newJanitor(c).Pass(context.Background())
			wantCondition(t, c, tc.status, tc.reason, tc.message)
		})
	}
}

// heldSweep is a cluster whose sweeps, once armed, stop at their first read
// after the Stigmers (the sandbox namespaces) until they are released.
type heldSweep struct {
	client.Client
	armed             atomic.Bool
	reached, released chan struct{}
}

func newHeldSweep(t *testing.T, objs ...client.Object) *heldSweep {
	h := &heldSweep{reached: make(chan struct{}), released: make(chan struct{})}
	h.Client = fakeCluster(t, interceptor.Funcs{List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
		if list.GetObjectKind().GroupVersionKind().Kind == "NamespaceList" && h.armed.CompareAndSwap(true, false) {
			close(h.reached)
			<-h.released
		}
		return c.List(ctx, list, opts...)
	}}, objs...)
	return h
}

// settle gives a goroutine that should block on the janitor's lock the time
// to reach it. Too short a wait could only hide a fault, never invent one.
func settle() { time.Sleep(100 * time.Millisecond) }

func TestAStigmerCreatedDuringASweepIsNeverSafeToUninstall(t *testing.T) {
	ctx := context.Background()
	first := aStigmer("stigmer", "first")
	h := newHeldSweep(t, first, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(h)
	// The last answer is StigmerExists, so a walk that judged it before
	// taking the lock would see nothing to withdraw.
	j.Pass(ctx)
	remove(t, h, first)

	h.armed.Store(true)
	var both sync.WaitGroup
	both.Add(2)
	go func() { defer both.Done(); j.Pass(ctx) }()
	<-h.reached
	second := aStigmer("stigmer", "second")
	create(t, h, second)
	go func() { defer both.Done(); hold(t, j, second)() }()
	settle()
	close(h.released)
	both.Wait()

	wantCondition(t, h, corev1.ConditionFalse, "StigmerExists", "Stigmer stigmer/second exists; delete it first")
}

// TestASweepThatFoundNoStigmerRemovesNothingAWalkInstalls forces the order
// that broke a running install: a sweep has listed no Stigmer, a first
// Stigmer is declared, and its walk installs CloudNativePG while the sweep
// is still going. A sweep that went on would delete what the walk put in,
// and the new database would never take a backup.
func TestASweepThatFoundNoStigmerRemovesNothingAWalkInstalls(t *testing.T) {
	ctx := context.Background()
	h := newHeldSweep(t, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(h)

	h.armed.Store(true)
	var both sync.WaitGroup
	both.Add(2)
	go func() { defer both.Done(); j.Pass(ctx) }()
	<-h.reached
	st := aStigmer("stigmer", "stigmer")
	create(t, h, st)
	go func() {
		defer both.Done()
		done := hold(t, j, st)
		create(t, h, definition(render.CNPGClusterCRD))
		done()
	}()
	settle()
	close(h.released)
	both.Wait()

	if err := h.Get(ctx, client.ObjectKey{Name: render.CNPGClusterCRD}, definition(render.CNPGClusterCRD)); err != nil {
		t.Errorf("the walk's CloudNativePG went with the sweep: %v", err)
	}
}

func TestAStigmerDeletedDuringItsWalkIsNotSafeToUninstallUntilTheWalkEnds(t *testing.T) {
	ctx := context.Background()
	st := aStigmer("stigmer", "stigmer")
	c := fakeCluster(t, interceptor.Funcs{}, st, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)

	done := hold(t, j, st)
	remove(t, c, st)
	swept := make(chan struct{})
	go func() { defer close(swept); j.Pass(ctx) }()
	settle()
	wantCondition(t, c, corev1.ConditionFalse, "StigmerExists", "Stigmer stigmer/stigmer exists; delete it first")
	// The walk installs a prerequisite for a Stigmer that is already gone.
	create(t, c, definition(render.CNPGClusterCRD))
	done()
	<-swept

	wantCondition(t, c, corev1.ConditionFalse, "CleaningUp",
		"removing CloudNativePG: waiting for CustomResourceDefinition clusters.postgresql.cnpg.io to go")
}

// TestAWalkForAStigmerDeletedWhileItWaitedInstallsNothing forces the order
// in which someone could act on a True that a walk was about to make false:
// the Stigmer is created and deleted while a sweep holds its walk up.
func TestAWalkForAStigmerDeletedWhileItWaitedInstallsNothing(t *testing.T) {
	ctx := context.Background()
	h := newHeldSweep(t, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(h)
	j.Pass(ctx)
	h.armed.Store(true)
	var both sync.WaitGroup
	both.Add(2)
	go func() { defer both.Done(); j.Pass(ctx) }()
	<-h.reached
	st := aStigmer("stigmer", "stigmer")
	create(t, h, st)
	go func() {
		defer both.Done()
		if done, exists, err := j.HoldForWalk(ctx, st); exists || err != nil || done != nil {
			t.Errorf("the walk goes on for a Stigmer that is gone: exists %v, %v", exists, err)
		}
	}()
	settle()
	remove(t, h, st)
	close(h.released)
	both.Wait()

	// Nothing is held any more, and the next pass finds nothing to clean up.
	j.Pass(ctx)
	wantCondition(t, h, corev1.ConditionTrue, "NothingToCleanUp", "nothing the operator installed remains")
}

func TestAWalkGoesOnOnlyForTheStigmerItRead(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name    string
		live    *stigmerv1.Stigmer
		failure error
	}{
		{name: "it is being deleted", live: aStigmer("stigmer", "stigmer", beingDeleted)},
		{name: "another took its name", live: aStigmer("stigmer", "stigmer", func(o client.Object) { o.SetUID("another") })},
		{name: "it cannot be read", live: aStigmer("stigmer", "stigmer"), failure: errors.New("etcd is away")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := fakeCluster(t, interceptor.Funcs{Get: func(ctx context.Context, c client.WithWatch, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
				if _, ok := obj.(*stigmerv1.Stigmer); ok && tc.failure != nil {
					return tc.failure
				}
				return c.Get(ctx, key, obj, opts...)
			}}, tc.live, operatorDeployment(operatorNamespace, "stigmer-operator"))
			j := newJanitor(c)
			done, exists, err := j.HoldForWalk(ctx, aStigmer("stigmer", "stigmer"))
			if exists || done != nil || !errors.Is(err, tc.failure) {
				t.Errorf("exists %v, err %v, want a walk that stops with %v", exists, err, tc.failure)
			}
			j.Pass(ctx) // blocks for good if the lock was kept
		})
	}
}

// TestTheAnswerIsWithdrawnBeforeTheStigmerIsReadAgain pins that order: read
// first, a delete between the two would still find a True to act on.
func TestTheAnswerIsWithdrawnBeforeTheStigmerIsReadAgain(t *testing.T) {
	var atRead *appsv1.DeploymentCondition
	c := fakeCluster(t, interceptor.Funcs{Get: func(ctx context.Context, c client.WithWatch, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
		if _, ok := obj.(*stigmerv1.Stigmer); ok {
			atRead = conditionOn(t, c, operatorNamespace, "stigmer-operator")
		}
		return c.Get(ctx, key, obj, opts...)
	}}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	j.Pass(context.Background())
	st := aStigmer("stigmer", "stigmer")
	create(t, c, st)
	hold(t, j, st)()
	if atRead == nil || atRead.Status != corev1.ConditionFalse {
		t.Errorf("when the Stigmer was read again the operator's Deployment said %+v", atRead)
	}
}

func TestAWalkWithdrawsTheAnswerBeforeItInstallsAnything(t *testing.T) {
	ctx := context.Background()
	c := fakeCluster(t, interceptor.Funcs{}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionTrue, "NothingToCleanUp", "nothing the operator installed remains")

	st := aStigmer("stigmer", "stigmer")
	create(t, c, st)
	defer hold(t, j, st)()
	wantCondition(t, c, corev1.ConditionFalse, "StigmerExists", "Stigmer stigmer/stigmer exists; delete it first")
}

func TestAFailedSweepTakesTrueAwayAndTheNextGoodOneGivesItBack(t *testing.T) {
	ctx := context.Background()
	var failing atomic.Bool
	c := fakeCluster(t, interceptor.Funcs{List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
		if failing.Load() && list.GetObjectKind().GroupVersionKind().Kind == "NamespaceList" {
			return errors.New("etcd is away")
		}
		return c.List(ctx, list, opts...)
	}}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	j.Pass(ctx)
	failing.Store(true)
	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionUnknown, "SweepFailed",
		"the last sweep failed and is tried again every 15 seconds: listing sandbox namespaces: etcd is away")
	failing.Store(false)
	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionTrue, "NothingToCleanUp", "nothing the operator installed remains")
}

// countedWrites counts the writes to a Deployment's status, and fails them
// while told to.
func countedWrites(writes *atomic.Int32, failing *atomic.Bool) interceptor.Funcs {
	return interceptor.Funcs{SubResourcePatch: func(ctx context.Context, c client.Client, sub string, obj client.Object, patch client.Patch, opts ...client.SubResourcePatchOption) error {
		writes.Add(1)
		if failing.Load() {
			return errors.New("the API server is restarting")
		}
		return c.SubResource(sub).Patch(ctx, obj, patch, opts...)
	}}
}

func TestTheConditionIsWrittenOnlyWhenItChangesAndComesBackWhenRemoved(t *testing.T) {
	ctx := context.Background()
	var writes atomic.Int32
	var failing atomic.Bool
	c := fakeCluster(t, countedWrites(&writes, &failing), operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	j.Pass(ctx)
	j.Pass(ctx)
	if n := writes.Load(); n != 1 {
		t.Errorf("two sweeps that found the same wrote the condition %d times, want 1", n)
	}

	var d appsv1.Deployment
	if err := c.Get(ctx, client.ObjectKey{Namespace: operatorNamespace, Name: "stigmer-operator"}, &d); err != nil {
		t.Fatal(err)
	}
	d.Status.Conditions = nil
	if err := c.Status().Update(ctx, &d); err != nil {
		t.Fatal(err)
	}
	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionTrue, "NothingToCleanUp", "nothing the operator installed remains")

	// The controller walks every 30 seconds; only its first walk writes.
	st := aStigmer("stigmer", "stigmer")
	create(t, c, st)
	writes.Store(0)
	hold(t, j, st)()
	hold(t, j, st)()
	j.Pass(ctx)
	if n := writes.Load(); n != 1 {
		t.Errorf("two walks and a sweep wrote the same answer %d times, want 1", n)
	}
}

func TestAWriteThatFailsHoldsNothingUpAndIsMadeAgain(t *testing.T) {
	ctx := context.Background()
	var writes atomic.Int32
	var failing atomic.Bool
	c := fakeCluster(t, countedWrites(&writes, &failing), operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	j.Pass(ctx)
	st := aStigmer("stigmer", "stigmer")
	create(t, c, st)

	failing.Store(true)
	hold(t, j, st)()
	failing.Store(false)
	hold(t, j, st)()
	wantCondition(t, c, corev1.ConditionFalse, "StigmerExists", "Stigmer stigmer/stigmer exists; delete it first")
}

func TestADeploymentThatCannotBeReadHoldsNothingUpAndIsTriedAgain(t *testing.T) {
	var failing atomic.Bool
	failing.Store(true)
	c := fakeCluster(t, interceptor.Funcs{List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
		if _, ok := list.(*appsv1.DeploymentList); ok && failing.Load() {
			return errors.New("the API server is restarting")
		}
		return c.List(ctx, list, opts...)
	}}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	j := newJanitor(c)
	st := aStigmer("stigmer", "stigmer")
	create(t, c, st)
	hold(t, j, st)()
	if got := conditionOn(t, c, operatorNamespace, "stigmer-operator"); got != nil {
		t.Fatalf("written without being read: %+v", got)
	}
	failing.Store(false)
	hold(t, j, st)()
	wantCondition(t, c, corev1.ConditionFalse, "StigmerExists", "Stigmer stigmer/stigmer exists; delete it first")
}

func TestTheTransitionTimeMovesOnlyWithTheStatus(t *testing.T) {
	ctx := context.Background()
	anHourAgo := metav1.NewTime(time.Now().Add(-time.Hour).Truncate(time.Second))
	d := operatorDeployment(operatorNamespace, "stigmer-operator")
	d.Status.Conditions = []appsv1.DeploymentCondition{{
		Type: stigmerv1.ConditionSafeToUninstall, Status: corev1.ConditionFalse, Reason: stigmerv1.ReasonStigmerExists,
		LastTransitionTime: anHourAgo, LastUpdateTime: anHourAgo,
	}}
	database := cluster("stigmer", "stigmer-postgres", ownedByStigmer)
	c := fakeCluster(t, interceptor.Funcs{}, d, definition(render.CNPGClusterCRD), database)
	j := newJanitor(c)

	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionFalse, "CleaningUp", "CloudNativePG waits for Cluster stigmer/stigmer-postgres to go")
	if got := conditionOn(t, c, d.Namespace, d.Name); !got.LastTransitionTime.Equal(&anHourAgo) || !got.LastUpdateTime.After(anHourAgo.Time) {
		t.Errorf("False to False: transition %s, update %s", got.LastTransitionTime, got.LastUpdateTime)
	}

	remove(t, c, database)
	remove(t, c, definition(render.CNPGClusterCRD))
	j.Pass(ctx)
	if got := conditionOn(t, c, d.Namespace, d.Name); got.Status != corev1.ConditionTrue || !got.LastTransitionTime.After(anHourAgo.Time) {
		t.Errorf("False to True: %+v", got)
	}
}

func TestTheConditionGoesOnTheOperatorsDeploymentsAndNoOthers(t *testing.T) {
	ctx := context.Background()
	available := appsv1.DeploymentCondition{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue, Reason: "MinimumReplicasAvailable"}
	first, second := operatorDeployment(operatorNamespace, "stigmer-operator"), operatorDeployment(operatorNamespace, "renamed")
	first.Status.Conditions = []appsv1.DeploymentCondition{available}
	other := operatorDeployment(operatorNamespace, "other")
	other.Labels = map[string]string{singleton.OperatorLabel: "something-else"}
	objs := []client.Object{first, second, other, operatorDeployment("elsewhere", "stigmer-operator")}
	c := fakeCluster(t, interceptor.Funcs{}, objs...)
	newJanitor(c).Pass(ctx)

	for _, d := range objs {
		want := d == client.Object(first) || d == client.Object(second)
		if got := conditionOn(t, c, d.GetNamespace(), d.GetName()); (got != nil) != want {
			t.Errorf("Deployment %s/%s carries %+v, want it written: %v", d.GetNamespace(), d.GetName(), got, want)
		}
	}
	var d appsv1.Deployment
	if err := c.Get(ctx, client.ObjectKeyFromObject(first), &d); err != nil {
		t.Fatal(err)
	}
	if len(d.Status.Conditions) != 2 || !slices.Contains(d.Status.Conditions, available) {
		t.Errorf("Kubernetes' own condition did not survive the write: %+v", d.Status.Conditions)
	}
}

func TestOutsideAClusterNothingIsWritten(t *testing.T) {
	c := fakeCluster(t, interceptor.Funcs{}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	New(c, "", time.Second).Pass(context.Background())
	if got := conditionOn(t, c, operatorNamespace, "stigmer-operator"); got != nil {
		t.Errorf("written on a Deployment that is not known to be this operator's: %+v", got)
	}
}

// TestTheLogIsCompleteBeforeTheAnswerIsGiven pins the order for whoever the
// condition wakes: the line that says what was removed is already there.
func TestTheLogIsCompleteBeforeTheAnswerIsGiven(t *testing.T) {
	var said bytes.Buffer
	var saidAtWrite []string
	c := fakeCluster(t, interceptor.Funcs{SubResourcePatch: func(ctx context.Context, c client.Client, sub string, obj client.Object, patch client.Patch, opts ...client.SubResourcePatchOption) error {
		saidAtWrite = append(saidAtWrite, said.String())
		return c.SubResource(sub).Patch(ctx, obj, patch, opts...)
	}}, operatorDeployment(operatorNamespace, "stigmer-operator"), definition(render.CNPGClusterCRD))
	j := newJanitor(c)
	ctx := logf.IntoContext(context.Background(), zap.New(zap.WriteTo(&said)))
	j.Pass(ctx)
	j.Pass(ctx)
	wantCondition(t, c, corev1.ConditionTrue, "NothingToCleanUp", "nothing the operator installed remains")
	if len(saidAtWrite) != 2 || !strings.Contains(saidAtWrite[1], "CloudNativePG: removed") {
		t.Errorf("at each write the log held %q, want the removal in the second", saidAtWrite)
	}
}

func TestTheLoopPassesAtOnceAndEndsWithTheManager(t *testing.T) {
	c := fakeCluster(t, interceptor.Funcs{}, operatorDeployment(operatorNamespace, "stigmer-operator"))
	ctx, cancel := context.WithCancel(context.Background())
	ended := make(chan error)
	go func() { ended <- New(c, operatorNamespace, time.Hour).Runnable()(ctx) }()
	deadline := time.Now().Add(10 * time.Second)
	for conditionOn(t, c, operatorNamespace, "stigmer-operator") == nil {
		if time.Now().After(deadline) {
			t.Fatal("the first pass waited for the first tick")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	if err := <-ended; err != nil {
		t.Error(err)
	}
}
