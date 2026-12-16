// Pins the sandbox runtime and the janitor against a real API server.
//
// Under agent-sandbox, with agent-sandbox already installed by someone else,
// the component makes the sandbox namespace, its fence and the server's Role
// and binding there, and never takes over a namespace of that name it did not
// make. A licensed install that declares the shared driver is refused in
// words naming the per-session drivers (computerless_test.go pins the one
// runner a per-session install keeps for agents without a computer).
//
// The janitor does nothing while a Stigmer exists, leaves a prerequisite
// someone else installed whole, keeps the operator's own while instances of
// its kinds remain, and deletes what carries the operator's stamp once none
// do, saying draining until it is gone. envtest runs no namespace
// controller, so a deleted namespace stays terminating and the sweep stops
// there, which is the order the janitor promises. It runs no kubelet either,
// so a deleted pod stays with the grace period it was given, which is what
// the janitor's shortening of it is read from.

package controller

import (
	"context"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/component"
	"github.com/stigmer/stigmer/deploy/operator/internal/janitor"
	"github.com/stigmer/stigmer/deploy/operator/internal/render"
)

// sandboxCRD is agent-sandbox's Sandbox definition at the version the
// janitor lists it by.
func sandboxCRD(labels map[string]string) *unstructured.Unstructured {
	u := stubCRD("agents.x-k8s.io", "sandboxes", "Sandbox", labels)
	versions := u.Object["spec"].(map[string]any)["versions"].([]any)
	versions[0].(map[string]any)["name"] = "v1beta1"
	return u
}

func TestAgentSandboxGivesTheServerItsNamespace(t *testing.T) {
	ctx := context.Background()
	ns := namespace(t)
	createIgnoringExisting(t, sandboxCRD(map[string]string{render.ManagedByLabel: "Helm"}))
	runningController(t, ns, "registry.k8s.io/agent-sandbox/agent-sandbox-controller:v0.1.0", true)
	s := stigmer(ns, "stigmer")
	s.UID = types.UID("u")
	s.Spec.ObjectStore = &stigmerv1.ObjectStoreSpec{S3: stigmerv1.S3Spec{Bucket: "acme", CredentialsSecret: corev1.LocalObjectReference{Name: "bucket"}}}
	s.Spec.Sandboxes = &stigmerv1.SandboxesSpec{Driver: stigmerv1.SandboxDriverAgentSandbox}
	env := &component.Env{Client: k8s, Reader: k8s, Stigmer: s}

	res, err := component.Sandboxes{}.Reconcile(ctx, env)
	if err != nil || res.Phase != stigmerv1.PhaseReady {
		t.Fatalf("agent-sandbox installed by someone else: %+v %v", res, err)
	}
	sandboxes := render.SandboxNamespace(s)
	var namespaceObj corev1.Namespace
	if err := k8s.Get(ctx, client.ObjectKey{Name: sandboxes}, &namespaceObj); err != nil {
		t.Fatalf("no sandbox namespace: %v", err)
	}
	if namespaceObj.Labels[render.ManagedByLabel] != render.ManagedByValue || namespaceObj.Labels["pod-security.kubernetes.io/enforce"] != "baseline" {
		t.Errorf("the sandbox namespace is not stamped or not held to baseline: %v", namespaceObj.Labels)
	}
	var binding rbacv1.RoleBinding
	if err := k8s.Get(ctx, client.ObjectKey{Namespace: sandboxes, Name: s.Name + "-sandboxes"}, &binding); err != nil {
		t.Fatalf("no RoleBinding for the server: %v", err)
	}
	if binding.Subjects[0].Name != render.ServerServiceAccount(s) || binding.Subjects[0].Namespace != ns {
		t.Errorf("the server's access is bound to %+v", binding.Subjects)
	}
	var fence networkingv1.NetworkPolicy
	if err := k8s.Get(ctx, client.ObjectKey{Namespace: sandboxes, Name: render.SandboxEgressPolicy(s)}, &fence); err != nil {
		t.Errorf("the sandboxes are not fenced: %v", err)
	}
	if res, err := (component.Sandboxes{}).Reconcile(ctx, env); err != nil || res.Phase != stigmerv1.PhaseReady {
		t.Fatalf("a second pass over the operator's own sandbox namespace: %+v %v", res, err)
	}
	unstamp(t, sandboxes)
}

func TestASandboxNamespaceSomeoneElseMadeIsNeverTakenOver(t *testing.T) {
	ctx := context.Background()
	ns := namespace(t)
	createIgnoringExisting(t, sandboxCRD(map[string]string{render.ManagedByLabel: "Helm"}))
	runningController(t, ns, "registry.k8s.io/agent-sandbox/agent-sandbox-controller:v0.1.0", true)
	s := stigmer(ns, "stigmer")
	s.UID = types.UID("u")
	s.Spec.ObjectStore = &stigmerv1.ObjectStoreSpec{S3: stigmerv1.S3Spec{Bucket: "acme", CredentialsSecret: corev1.LocalObjectReference{Name: "bucket"}}}
	s.Spec.Sandboxes = &stigmerv1.SandboxesSpec{Driver: stigmerv1.SandboxDriverAgentSandbox}
	theirs := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: render.SandboxNamespace(s), Labels: map[string]string{"team": "data"}}}
	if err := k8s.Create(ctx, theirs); err != nil {
		t.Fatal(err)
	}

	res, err := component.Sandboxes{}.Reconcile(ctx, &component.Env{Client: k8s, Reader: k8s, Stigmer: s})
	if err != nil || res.Phase != stigmerv1.PhaseRefused || !strings.Contains(res.Message, "did not make it") {
		t.Fatalf("a namespace someone else made: %+v %v", res, err)
	}
	var after corev1.Namespace
	if err := k8s.Get(ctx, client.ObjectKey{Name: theirs.Name}, &after); err != nil {
		t.Fatal(err)
	}
	if _, stamped := after.Labels[render.ManagedByLabel]; stamped || after.Labels["pod-security.kubernetes.io/enforce"] != "" || after.Labels["team"] != "data" {
		t.Errorf("their namespace was changed: %v", after.Labels)
	}
	var fence networkingv1.NetworkPolicy
	if err := k8s.Get(ctx, client.ObjectKey{Namespace: theirs.Name, Name: render.SandboxEgressPolicy(s)}, &fence); !apierrors.IsNotFound(err) {
		t.Errorf("their namespace was fenced: %v", err)
	}
}

// unstamp takes the operator's stamp off a namespace a test made, so the
// janitor's later sweeps leave it alone: envtest never finishes deleting a
// namespace.
func unstamp(t *testing.T, name string) {
	t.Helper()
	var ns corev1.Namespace
	if err := k8s.Get(context.Background(), client.ObjectKey{Name: name}, &ns); err != nil {
		t.Fatal(err)
	}
	delete(ns.Labels, render.ManagedByLabel)
	if err := k8s.Update(context.Background(), &ns); err != nil {
		t.Fatal(err)
	}
}

func TestALicensedInstallMustRunPerSessionSandboxes(t *testing.T) {
	ns := namespace(t)
	s := stigmer(ns, "stigmer")
	s.Spec.Identity = &stigmerv1.IdentitySpec{OIDC: &stigmerv1.OIDCSpec{Issuer: "https://issuer", Audience: "a"}}
	s.Spec.Enterprise = &stigmerv1.EnterpriseSpec{License: &stigmerv1.SecretKeySelector{Name: "l", Key: "k"}}
	res, err := component.Runner{}.Reconcile(context.Background(), &component.Env{Client: k8s, Reader: k8s, Stigmer: s})
	if err != nil || res.Phase != stigmerv1.PhaseRefused || !strings.Contains(res.Message, "spec.sandboxes.driver agentSandbox") {
		t.Errorf("a licensed install on the shared runner: %+v %v", res, err)
	}
}

func TestTheJanitor(t *testing.T) {
	ctx := context.Background()
	deleteStigmersElsewhere(t)
	direct := janitor.Direct{Reader: k8s, Writer: k8s}
	stamp := map[string]string{render.ManagedByLabel: render.ManagedByValue}

	// While a Stigmer exists, nothing is swept.
	present := stigmer(namespace(t), "present")
	if err := k8s.Create(ctx, present); err != nil {
		t.Fatal(err)
	}
	if found, out, err := janitor.Sweep(ctx, direct); err != nil || out != nil || len(found) != 1 || found[0].Name != "present" {
		t.Fatalf("a sweep beside a Stigmer: %+v %+v %v", found, out, err)
	}
	if err := k8s.Delete(ctx, present); err != nil {
		t.Fatal(err)
	}

	// agent-sandbox, the operator's own, with a Sandbox still running.
	crd := sandboxCRD(stamp)
	if err := k8s.Delete(ctx, crd); err != nil && !apierrors.IsNotFound(err) {
		t.Fatal(err)
	}
	waitGone(t, crd)
	if err := k8s.Create(ctx, sandboxCRD(stamp)); err != nil {
		t.Fatal(err)
	}
	waitEstablished(t, "sandboxes.agents.x-k8s.io")
	box := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "agents.x-k8s.io/v1beta1", "kind": "Sandbox",
		"metadata": map[string]any{"name": "session", "namespace": namespace(t)},
	}}
	if err := k8s.Create(ctx, box); err != nil {
		t.Fatal(err)
	}
	out := sweep(t, direct)
	if o := outcome(out, "agent-sandbox"); o.Verdict != janitor.KeptInUse || !strings.Contains(o.Detail, "Sandbox") {
		t.Errorf("agent-sandbox with a Sandbox left: %+v", o)
	}

	// No Sandbox left: the stamped definition goes, and the stamped
	// namespace is deleted; it stays terminating under envtest.
	if err := k8s.Delete(ctx, box); err != nil {
		t.Fatal(err)
	}
	createIgnoringExisting(t, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "agent-sandbox-system", Labels: stamp}})
	out = sweep(t, direct)
	if o := outcome(out, "agent-sandbox"); o.Verdict != janitor.Draining {
		t.Errorf("agent-sandbox, unused: %+v", o)
	}
	waitGone(t, sandboxCRD(nil))
	var gone corev1.Namespace
	if err := k8s.Get(ctx, client.ObjectKey{Name: "agent-sandbox-system"}, &gone); err == nil && gone.DeletionTimestamp == nil {
		t.Error("agent-sandbox's own namespace was not deleted")
	}

	// Someone else's definition is never touched.
	if err := k8s.Create(ctx, sandboxCRD(map[string]string{render.ManagedByLabel: "Helm"})); err != nil {
		t.Fatal(err)
	}
	waitEstablished(t, "sandboxes.agents.x-k8s.io")
	out = sweep(t, direct)
	if o := outcome(out, "agent-sandbox"); o.Verdict != janitor.KeptForeign {
		t.Errorf("someone else's agent-sandbox: %+v", o)
	}
}

// TestTheJanitorStopsAtAStampedSandboxNamespace pins the order: sandboxes go
// before the runtime that clears them.
func TestTheJanitorStopsAtAStampedSandboxNamespace(t *testing.T) {
	ctx := context.Background()
	deleteStigmersElsewhere(t)
	ns := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "janitor-sandboxes", Labels: map[string]string{
		render.ManagedByLabel: render.ManagedByValue, render.ComponentLabel: render.ComponentSandboxes,
	}}}
	createIgnoringExisting(t, ns)
	out := sweep(t, janitor.Direct{Reader: k8s, Writer: k8s})
	if len(out) != 1 || out[0].Verdict != janitor.Draining {
		t.Errorf("a sweep went past a draining sandbox namespace: %+v", out)
	}
	var got corev1.Namespace
	if err := k8s.Get(ctx, client.ObjectKey{Name: ns.Name}, &got); err == nil && got.DeletionTimestamp == nil {
		t.Error("the stamped sandbox namespace was not deleted")
	}
	unstamp(t, ns.Name)
}

// TestTheJanitorStopsWhatRunsInAStampedSandboxNamespace pins that a sandbox
// at work never holds the cleanup for its own grace period (an hour for a
// Substrate worker, ten minutes for an agent-sandbox pod): every pod in a
// sandbox namespace the operator made gets the janitor's, in the sweep that
// deletes the namespace and in one that finds it already terminating. A
// shorter one is kept, a second sweep changes nothing, and a pod anywhere
// else is not touched. Once the last pod is gone the namespace is written
// exactly once, which is what makes Kubernetes look at it again now and not
// minutes later.
func TestTheJanitorStopsWhatRunsInAStampedSandboxNamespace(t *testing.T) {
	for _, tc := range []struct {
		name        string
		terminating bool
	}{
		{name: "janitor-awake-now"},
		{name: "janitor-awake-stuck", terminating: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			deleteStigmersElsewhere(t)
			direct := janitor.Direct{Reader: k8s, Writer: k8s}
			ns := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: tc.name, Labels: map[string]string{
				render.ManagedByLabel: render.ManagedByValue, render.ComponentLabel: render.ComponentSandboxes,
			}}}
			if err := k8s.Create(ctx, ns); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { unstamp(t, ns.Name) })
			elsewhere := namespace(t)

			// A namespace's own deletion stops its pods with the grace period
			// each declares; "running" is one that deletion has not reached.
			stopping := map[string]int64{"worker": 3600, "mid-turn": 600, "quick": 10}
			for name, grace := range stopping {
				stopPod(t, runningPod(t, ns.Name, name, grace))
			}
			runningPod(t, ns.Name, "running", 3600)
			runningPod(t, elsewhere, "running", 3600)
			stopPod(t, runningPod(t, elsewhere, "stopping", 3600))
			if tc.terminating {
				if err := k8s.Delete(ctx, ns); err != nil {
					t.Fatal(err)
				}
			}

			out := sweep(t, direct)
			if len(out) != 1 || out[0].Verdict != janitor.Draining || !strings.Contains(out[0].Detail, ns.Name+", 4 pods stopping") {
				t.Errorf("the sweep does not say what it waits for: %+v", out)
			}
			swept := namespaceVersion(t, ns.Name)
			after := map[string]string{}
			for name, want := range map[string]int64{"worker": 30, "mid-turn": 30, "running": 30, "quick": 10} {
				pod := readPod(t, ns.Name, name)
				if pod.DeletionGracePeriodSeconds == nil {
					t.Errorf("pod %s was not told to stop", name)
				} else if got := *pod.DeletionGracePeriodSeconds; got != want {
					t.Errorf("pod %s may take %d s to stop, want %d", name, got, want)
				}
				after[name] = pod.ResourceVersion
			}
			if pod := readPod(t, elsewhere, "running"); pod.DeletionTimestamp != nil {
				t.Error("a pod outside the sandbox namespace was stopped")
			}
			if pod := readPod(t, elsewhere, "stopping"); *pod.DeletionGracePeriodSeconds != 3600 {
				t.Errorf("a pod outside the sandbox namespace had its grace period cut to %d s", *pod.DeletionGracePeriodSeconds)
			}

			sweep(t, direct)
			for name, version := range after {
				if pod := readPod(t, ns.Name, name); pod.ResourceVersion != version {
					t.Errorf("a second sweep wrote pod %s again", name)
				}
			}

			if version := namespaceVersion(t, ns.Name); version != swept {
				t.Error("the namespace was written while its pods were still stopping")
			}

			// One pod left, then none: the count follows.
			for _, name := range []string{"worker", "mid-turn", "quick"} {
				removePod(t, ns.Name, name)
			}
			if out := sweep(t, direct); !strings.HasSuffix(out[0].Detail, ns.Name+", 1 pod stopping") {
				t.Errorf("with one pod left: %+v", out)
			}
			before := namespaceVersion(t, ns.Name)
			removePod(t, ns.Name, "running")
			if out := sweep(t, direct); len(out) != 1 || out[0].Verdict != janitor.Draining || !strings.HasSuffix(out[0].Detail, ns.Name) {
				t.Errorf("with no pod left: %+v", out)
			}
			marked := namespaceVersion(t, ns.Name)
			if marked == before {
				t.Error("the emptied namespace was not written, so Kubernetes returns to it only on its own schedule")
			}
			sweep(t, direct)
			if again := namespaceVersion(t, ns.Name); again != marked {
				t.Error("a later sweep wrote the emptied namespace again")
			}
		})
	}
}

// runningPod creates a pod placed on a node: the API server deletes an
// unplaced one at once, whatever its grace period.
func runningPod(t *testing.T, ns, name string, graceSeconds int64) *corev1.Pod {
	t.Helper()
	pod := &corev1.Pod{
		ObjectMeta: metav1.ObjectMeta{Namespace: ns, Name: name},
		Spec: corev1.PodSpec{
			NodeName:                      "node-1",
			TerminationGracePeriodSeconds: &graceSeconds,
			Containers:                    []corev1.Container{{Name: "c", Image: "example.com/c"}},
		},
	}
	if err := k8s.Create(context.Background(), pod); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { removePod(t, ns, name) })
	return pod
}

// stopPod deletes a pod with its own grace period, as a namespace's deletion
// does.
func stopPod(t *testing.T, pod *corev1.Pod) {
	t.Helper()
	if err := k8s.Delete(context.Background(), pod); err != nil {
		t.Fatal(err)
	}
}

// removePod takes a pod's record away, as the kubelet does once the pod has
// stopped.
func removePod(t *testing.T, ns, name string) {
	t.Helper()
	pod := &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Namespace: ns, Name: name}}
	if err := k8s.Delete(context.Background(), pod, client.GracePeriodSeconds(0)); err != nil && !apierrors.IsNotFound(err) {
		t.Fatal(err)
	}
}

// namespaceVersion is a namespace's resource version, which moves on every
// write that changes it.
func namespaceVersion(t *testing.T, name string) string {
	t.Helper()
	var ns corev1.Namespace
	if err := k8s.Get(context.Background(), client.ObjectKey{Name: name}, &ns); err != nil {
		t.Fatal(err)
	}
	return ns.ResourceVersion
}

func readPod(t *testing.T, ns, name string) corev1.Pod {
	t.Helper()
	var pod corev1.Pod
	if err := k8s.Get(context.Background(), client.ObjectKey{Namespace: ns, Name: name}, &pod); err != nil {
		t.Fatal(err)
	}
	return pod
}

// waitGone waits for an object to be deleted.
func waitGone(t *testing.T, obj *unstructured.Unstructured) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		got := &unstructured.Unstructured{}
		got.SetGroupVersionKind(obj.GroupVersionKind())
		if err := k8s.Get(context.Background(), client.ObjectKey{Name: obj.GetName(), Namespace: obj.GetNamespace()}, got); apierrors.IsNotFound(err) {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("%s %s was never deleted", obj.GetKind(), obj.GetName())
}

// waitEstablished waits for a definition to serve its kind.
func waitEstablished(t *testing.T, name string) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		crd := &unstructured.Unstructured{}
		crd.SetGroupVersionKind(stubCRD("", "", "", nil).GroupVersionKind())
		if err := k8s.Get(context.Background(), client.ObjectKey{Name: name}, crd); err == nil {
			conditions, _, _ := unstructured.NestedSlice(crd.Object, "status", "conditions")
			for _, c := range conditions {
				if m, ok := c.(map[string]any); ok && m["type"] == "Established" && m["status"] == "True" {
					return
				}
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("definition %s was never established", name)
}

func sweep(t *testing.T, c janitor.Client) []janitor.Outcome {
	t.Helper()
	_, out, err := janitor.Sweep(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func outcome(out []janitor.Outcome, name string) janitor.Outcome {
	for _, o := range out {
		if o.Name == name {
			return o
		}
	}
	return janitor.Outcome{}
}
