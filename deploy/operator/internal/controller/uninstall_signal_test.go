// Pins the condition that says the operator can be uninstalled against a
// real API server: it merges into a Deployment's status beside the two
// conditions Kubernetes keeps there, and the controller withdraws it before
// its first component runs, and installs nothing for a Stigmer that was
// deleted since it read it. What it says, and when, is pinned in
// internal/janitor; nothing here can reach True, because envtest never
// finishes deleting a namespace.

package controller

import (
	"context"
	"testing"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/component"
	"github.com/stigmer/stigmer/deploy/operator/internal/janitor"
	"github.com/stigmer/stigmer/deploy/operator/internal/singleton"
)

// watcher is a component that reads the Deployment's conditions when it is
// first asked to install something.
type watcher struct {
	read func() map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition
	saw  map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition
}

func (*watcher) Name() string           { return "watcher" }
func (*watcher) Dependencies() []string { return nil }
func (w *watcher) Reconcile(context.Context, *component.Env) (component.Result, error) {
	w.saw = w.read()
	return component.Result{Phase: stigmerv1.PhaseReady, Reason: stigmerv1.ReasonHealthy}, nil
}

func TestAStigmerWithdrawsSafeToUninstallBeforeAnythingIsInstalled(t *testing.T) {
	deleteStigmersElsewhere(t)
	ctx := context.Background()
	operatorNS := namespace(t)
	d := runningController(t, operatorNS, "ghcr.io/stigmer/stigmer-operator:v0.0.0", true)
	d.Labels = map[string]string{singleton.OperatorLabel: singleton.OperatorLabelValue}
	if err := k8s.Update(ctx, d); err != nil {
		t.Fatal(err)
	}
	kubernetes := []appsv1.DeploymentCondition{
		{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue, Reason: "MinimumReplicasAvailable", Message: "Deployment has minimum availability."},
		{Type: appsv1.DeploymentProgressing, Status: corev1.ConditionTrue, Reason: "NewReplicaSetAvailable", Message: "ReplicaSet has successfully progressed."},
	}
	d.Status.Conditions = append([]appsv1.DeploymentCondition{
		{Type: stigmerv1.ConditionSafeToUninstall, Status: corev1.ConditionTrue, Reason: stigmerv1.ReasonNothingToCleanUp},
	}, kubernetes...)
	if err := k8s.Status().Update(ctx, d); err != nil {
		t.Fatal(err)
	}

	w := &watcher{read: func() map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition {
		var got appsv1.Deployment
		if err := k8s.Get(ctx, client.ObjectKeyFromObject(d), &got); err != nil {
			t.Fatal(err)
		}
		byType := map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition{}
		for _, c := range got.Status.Conditions {
			byType[c.Type] = c
		}
		return byType
	}}
	s := stigmer(namespace(t), "stigmer")
	if err := k8s.Create(ctx, s); err != nil {
		t.Fatal(err)
	}
	r := &StigmerReconciler{Client: k8s, Reader: k8s, Components: []component.Component{w}, Janitor: janitor.New(k8s, operatorNS, 15*time.Second)}
	reconcileOnce(t, r, s)

	if c := w.saw[stigmerv1.ConditionSafeToUninstall]; c.Status != corev1.ConditionFalse || c.Reason != stigmerv1.ReasonStigmerExists {
		t.Errorf("when the first component ran the operator's Deployment said %+v", c)
	}
	for _, want := range kubernetes {
		if got := w.saw[want.Type]; got.Status != want.Status || got.Reason != want.Reason || got.Message != want.Message {
			t.Errorf("Kubernetes' %s did not survive the write: %+v", want.Type, got)
		}
	}
	if len(w.saw) != 3 {
		t.Errorf("the Deployment carries %d conditions, want 3: %+v", len(w.saw), w.saw)
	}
}

// behind is the manager's cache a moment behind the API server: it still
// returns a Stigmer that is gone.
type behind struct {
	client.Client
	stigmer *stigmerv1.Stigmer
}

func (b behind) Get(ctx context.Context, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
	if st, ok := obj.(*stigmerv1.Stigmer); ok {
		b.stigmer.DeepCopyInto(st)
		return nil
	}
	return b.Client.Get(ctx, key, obj, opts...)
}

func TestNothingIsInstalledForAStigmerDeletedSinceItWasRead(t *testing.T) {
	deleteStigmersElsewhere(t)
	ctx := context.Background()
	s := stigmer(namespace(t), "stigmer")
	if err := k8s.Create(ctx, s); err != nil {
		t.Fatal(err)
	}
	if err := k8s.Delete(ctx, s.DeepCopy()); err != nil {
		t.Fatal(err)
	}
	ran := false
	w := &watcher{read: func() map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition { ran = true; return nil }}
	r := &StigmerReconciler{Client: behind{k8s, s}, Reader: k8s, Components: []component.Component{w}, Janitor: janitor.New(k8s, namespace(t), 15*time.Second)}
	if res, err := r.Reconcile(ctx, ctrl.Request{NamespacedName: client.ObjectKeyFromObject(s)}); err != nil || !res.IsZero() {
		t.Errorf("the walk of a Stigmer that is gone: %+v %v", res, err)
	}
	if ran {
		t.Error("a component ran for a Stigmer that is gone")
	}
}

// TestAWalkThatCannotReadItsStigmerAgainIsRetried pins that it neither
// installs on a guess nor waits for someone to touch the Stigmer.
func TestAWalkThatCannotReadItsStigmerAgainIsRetried(t *testing.T) {
	deleteStigmersElsewhere(t)
	s := stigmer(namespace(t), "stigmer")
	if err := k8s.Create(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	ran := false
	w := &watcher{read: func() map[appsv1.DeploymentConditionType]appsv1.DeploymentCondition { ran = true; return nil }}
	cut, cancel := context.WithCancel(context.Background())
	cancel()
	r := &StigmerReconciler{Client: behind{k8s, s}, Reader: k8s, Components: []component.Component{w}, Janitor: janitor.New(k8s, "", 15*time.Second)}
	if res, err := r.Reconcile(cut, ctrl.Request{NamespacedName: client.ObjectKeyFromObject(s)}); err != nil || res.RequeueAfter != RequeueAfter {
		t.Errorf("a walk cut off from the API server: %+v %v", res, err)
	}
	if ran {
		t.Error("a component ran for a Stigmer nobody could read")
	}
}
