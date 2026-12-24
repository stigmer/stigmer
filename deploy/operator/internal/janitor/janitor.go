// The janitor: once no Stigmer remains, it removes what this operator
// installed at the cluster level, and nothing anyone else installed.
//
// Deleting a Stigmer removes everything it owns through owner references:
// the server, the database cluster, Temporal, the front door. What it
// cannot own is cluster-scoped or in another namespace: the sandbox
// namespace with the sandboxes in it, and the operators the install needed
// (agent-sandbox, CloudNativePG's backup plugin, CloudNativePG). The
// janitor removes those, in an order that lets each controller finish its
// own objects first:
//
//  1. the sandbox namespaces the operator made, with their sandboxes (the
//     ones at work included), the Substrate worker pool and the server's
//     access in them;
//  2. the label that admitted the server's namespace to Agent Substrate's
//     API, withdrawn under the field manager that set it;
//  3. Agent Substrate, once no WorkerPool remains anywhere: its two
//     namespaces take its database, its key material and (through their
//     owner references) the trust bundles its controllers wrote, and what
//     an earlier release the operator carried installed and this one
//     dropped goes with it (install.Retired);
//  4. agent-sandbox, once no Sandbox remains anywhere;
//  5. the backup plugin, once no ObjectStore and no database pod remains;
//  6. CloudNativePG, once no Cluster and no database pod remains.
//
// It runs only when no Stigmer exists: a Stigmer's owned database is
// deleted by garbage collection after the Stigmer is gone, and CloudNativePG
// must still be running then to clear the Cluster's own finalizer. So there
// is no finalizer on the Stigmer, and the janitor sweeps again while
// anything is draining.
//
// A sandbox at work is stopped, never waited for. Left to itself it takes
// minutes to stop: a Substrate worker waits up to 30 for its actor to be
// saved, an agent-sandbox pod up to 9 for its turn to reach a step the next
// pod can continue from. Both waits protect an upgrade or a scale-down. Here
// the server that would save the actor was deleted with the Stigmer and no
// next pod is coming, so waiting saves nothing and holds everything below it.
// So the sweep that deletes a sandbox namespace also cuts short the grace
// period of every pod in it, in that order, because a terminating namespace
// refuses replacements, and in one sweep, because the next may find a new
// Stigmer and do nothing. Kubernetes plans its next look at the namespace
// from the grace period each pod declared, not the one it was left with, so
// the sweep that finds the last pod gone also writes the namespace once,
// which brings that look forward.
//
// Within one prerequisite, objects of the kinds its own definitions declare
// (Substrate's gVisor SandboxConfig) go first, and the rest only once they
// are gone: their controller may hold a finalizer on them, and it must
// still be running to lift it.
//
// Every object is checked for the operator's stamp before it is deleted. A
// prerequisite whose definition someone else installed is theirs, and is
// left whole. Each sweep reports one verdict per prerequisite: removed, kept
// (someone else installed it), in use (someone else's objects use it),
// waiting (the last Stigmer's own objects still use it), or draining
// (deleted, not yet gone).
//
// In use and waiting are told apart because only one of them ends. Nothing
// is safe to uninstall while something waits or drains; another team's
// database may stay for good, and nobody waits for it. An object is leaving
// when it is being deleted or a Stigmer owns it (none exists by then, so
// garbage collection has yet to reach it); a database pod also when it goes
// with its Cluster, and that is gone or leaving. Everything else is someone
// else's. That includes a database the owner kept with --cascade=orphan,
// which strips the owner, and a connection pooler in front of a deleted
// database, which CloudNativePG never removes.
//
// The Stigmer carries every other status, and it is gone by now. So the
// answer goes on the operator's own Deployment, as one condition a pipeline
// can wait for between the two steps of an uninstall (signal.go).

package janitor

import (
	"context"
	"fmt"
	"slices"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"sigs.k8s.io/controller-runtime/pkg/client"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/manifests"
	"github.com/stigmer/stigmer/deploy/operator/internal/render"
	"github.com/stigmer/stigmer/deploy/operator/internal/substrate"
	"github.com/stigmer/stigmer/deploy/operator/internal/substrate/install"
)

// Verdict is what a sweep did with one prerequisite.
type Verdict string

const (
	// Removed: nothing of it remains.
	Removed Verdict = "removed"
	// KeptForeign: someone else installed it, so it stays.
	KeptForeign Verdict = "kept, installed by someone else"
	// KeptInUse: someone else's objects use it, so it stays, for as long as
	// they do.
	KeptInUse Verdict = "kept, still in use"
	// Leaving: the last Stigmer's own objects, or ones already being deleted,
	// use it. They are going, and it goes after them.
	Leaving Verdict = "waiting"
	// Draining: deleted, and not yet gone.
	Draining Verdict = "draining"
)

// Outcome is one prerequisite's verdict. Its detail names one object and
// counts the rest, so it stays a line on a cluster with many.
type Outcome struct {
	Name    string
	Verdict Verdict
	Detail  string
}

// unfinished reports a verdict that ends only with another sweep.
func (o Outcome) unfinished() bool {
	return o.Verdict == Draining || o.Verdict == Leaving
}

// Done reports whether nothing of the operator's is left to remove.
func Done(outcomes []Outcome) bool {
	return !slices.ContainsFunc(outcomes, Outcome.unfinished)
}

// sandboxStopSeconds is how long a pod in a sandbox namespace gets to stop
// once no Stigmer remains: Kubernetes' own default for an orderly stop. It
// buys no save. It is never 0, which drops the pod's record before its node
// has confirmed that the sandbox stopped.
const sandboxStopSeconds int64 = 30

// podsStoppedAnnotation marks a terminating sandbox namespace whose last pod
// is gone. Nothing reads it but the janitor, to write it once; the write is
// the point. The namespace controller comes back to a namespace with pods in
// it after half the longest grace period they declare (half an hour for a
// Substrate worker) or at its resync, up to 5 minutes away, and within
// seconds of any change to the namespace.
const podsStoppedAnnotation = "stigmer.ai/pods-stopped"

// Client reads straight from the API server, deletes, and writes the
// condition on the operator's Deployment.
type Client interface {
	client.Reader
	client.Writer
	client.StatusClient
}

// prerequisite is one cluster-level piece the janitor may remove.
type prerequisite struct {
	name string
	// crd is the definition its install is recognised by.
	crd string
	// instances are kinds whose objects keep it in place.
	instances []schema.GroupVersionKind
	// databasePods is whether a CloudNativePG database's pods keep it in
	// place: they outlive their Cluster object while they shut down, and
	// their last step (archiving the final WAL) needs both CloudNativePG and
	// its backup plugin running.
	databasePods bool
	// manifests is the release the operator applied.
	manifests func() ([]*unstructured.Unstructured, error)
}

// cnpgInstanceLabel marks a CloudNativePG database's pods with the name of
// their Cluster.
const cnpgInstanceLabel = "cnpg.io/cluster"

// cnpgJobRoleLabel marks the pods of CloudNativePG's own Jobs (the one that
// creates a database, the one that joins a replica), whose Job the Cluster
// owns.
const cnpgJobRoleLabel = "cnpg.io/jobRole"

// clusterGVK is a CloudNativePG database.
var clusterGVK = schema.GroupVersionKind{Group: "postgresql.cnpg.io", Version: "v1", Kind: "Cluster"}

// substrateObjects is what the operator applied for Agent Substrate, with
// what an earlier release it carried applied and the embedded one dropped.
func substrateObjects() ([]*unstructured.Unstructured, error) {
	objs, err := install.Objects()
	if err != nil {
		return nil, err
	}
	return append(objs, install.Retired()...), nil
}

// prerequisites is every cluster-level piece, in the order they come down.
func prerequisites() []prerequisite {
	return []prerequisite{
		{
			name:      "Agent Substrate",
			crd:       substrate.WorkerPoolCRD,
			instances: []schema.GroupVersionKind{render.SubstratePoolGVK},
			manifests: substrateObjects,
		},
		{
			name:      "agent-sandbox",
			crd:       "sandboxes.agents.x-k8s.io",
			instances: []schema.GroupVersionKind{{Group: "agents.x-k8s.io", Version: "v1beta1", Kind: "Sandbox"}},
			manifests: manifests.AgentSandbox,
		},
		{
			name:         "the Barman Cloud backup plugin",
			crd:          "objectstores.barmancloud.cnpg.io",
			instances:    []schema.GroupVersionKind{{Group: "barmancloud.cnpg.io", Version: "v1", Kind: "ObjectStore"}},
			databasePods: true,
			manifests:    manifests.BarmanCloudPlugin,
		},
		{
			name:         "CloudNativePG",
			crd:          render.CNPGClusterCRD,
			instances:    []schema.GroupVersionKind{clusterGVK},
			databasePods: true,
			manifests:    manifests.CloudNativePG,
		},
	}
}

// Sweep removes what the operator installed, if no Stigmer remains. When one
// does, it returns the Stigmers and does nothing else. Reads go straight to
// the API server, never through the operator's cache: a cached read of an
// arbitrary kind would start a cluster-wide watch of it, Secrets included.
func Sweep(ctx context.Context, c Client) ([]stigmerv1.Stigmer, []Outcome, error) {
	var stigmers stigmerv1.StigmerList
	if err := c.List(ctx, &stigmers); err != nil {
		return nil, nil, fmt.Errorf("listing Stigmers: %w", err)
	}
	if len(stigmers.Items) > 0 {
		return stigmers.Items, nil, nil
	}
	outcomes, err := sweepInstalled(ctx, c)
	return nil, outcomes, err
}

// sweepInstalled removes what the operator installed, in order, up to the
// first piece that is still draining.
func sweepInstalled(ctx context.Context, c Client) ([]Outcome, error) {
	outcomes := []Outcome{}
	o, err := sweepSandboxNamespaces(ctx, c)
	if err != nil {
		return nil, err
	}
	outcomes = append(outcomes, o)
	if o.Verdict == Draining {
		// agent-sandbox's and Substrate's controllers still clear the
		// sandboxes and workers in them.
		return outcomes, nil
	}
	o, err = withdrawAPIAccess(ctx, c)
	if err != nil {
		return nil, err
	}
	outcomes = append(outcomes, o)
	for _, p := range prerequisites() {
		o, err := sweepPrerequisite(ctx, c, p)
		if err != nil {
			return nil, err
		}
		outcomes = append(outcomes, o)
		if o.Verdict == Draining {
			// The next one may still be serving this one's objects.
			break
		}
	}
	return outcomes, nil
}

// sweepSandboxNamespaces deletes the sandbox namespaces the operator made and
// stops what runs in them.
func sweepSandboxNamespaces(ctx context.Context, c Client) (Outcome, error) {
	out := Outcome{Name: "sandbox namespaces", Verdict: Removed}
	var namespaces metav1.PartialObjectMetadataList
	namespaces.SetGroupVersionKind(schema.GroupVersionKind{Version: "v1", Kind: "NamespaceList"})
	if err := c.List(ctx, &namespaces, client.MatchingLabels{
		render.ManagedByLabel: render.ManagedByValue,
		render.ComponentLabel: render.ComponentSandboxes,
	}); err != nil {
		return out, fmt.Errorf("listing sandbox namespaces: %w", err)
	}
	var draining []string
	for i := range namespaces.Items {
		ns := &namespaces.Items[i]
		if ns.DeletionTimestamp == nil {
			if err := c.Delete(ctx, ns); err != nil && !apierrors.IsNotFound(err) {
				return out, fmt.Errorf("deleting namespace %s: %w", ns.Name, err)
			}
		}
		stopping, err := stopPods(ctx, c, ns.Name)
		if err != nil {
			return out, err
		}
		if stopping == 0 && ns.DeletionTimestamp != nil {
			if err := markPodsStopped(ctx, c, ns); err != nil {
				return out, err
			}
		}
		detail := "namespace " + ns.Name
		switch stopping {
		case 0:
		case 1:
			detail += ", 1 pod stopping"
		default:
			detail += fmt.Sprintf(", %d pods stopping", stopping)
		}
		draining = append(draining, detail)
	}
	if len(draining) > 0 {
		out.Verdict = Draining
		out.Detail = strings.Join(draining, " and ")
	}
	return out, nil
}

// markPodsStopped writes podsStoppedAnnotation on a terminating namespace,
// once.
func markPodsStopped(ctx context.Context, c Client, ns *metav1.PartialObjectMetadata) error {
	if _, marked := ns.Annotations[podsStoppedAnnotation]; marked {
		return nil
	}
	before := ns.DeepCopy()
	metav1.SetMetaDataAnnotation(&ns.ObjectMeta, podsStoppedAnnotation, "true")
	if err := c.Patch(ctx, ns, client.MergeFrom(before)); err != nil && !apierrors.IsNotFound(err) {
		return fmt.Errorf("marking namespace %s emptied of pods: %w", ns.Name, err)
	}
	return nil
}

// stopPods gives every pod in a terminating sandbox namespace at most
// sandboxStopSeconds to stop, and returns how many have yet to. It takes
// every pod, whoever labelled it: the operator owns the namespace whole, and
// agent-sandbox's pods carry the server's label, not the operator's. A second
// delete may only shorten a terminating pod's grace period, so a pod already
// within it is left alone.
func stopPods(ctx context.Context, c Client, namespace string) (int, error) {
	var pods metav1.PartialObjectMetadataList
	pods.SetGroupVersionKind(schema.GroupVersionKind{Version: "v1", Kind: "PodList"})
	if err := c.List(ctx, &pods, client.InNamespace(namespace)); err != nil {
		return 0, fmt.Errorf("listing pods in namespace %s: %w", namespace, err)
	}
	stopping := 0
	for i := range pods.Items {
		pod := &pods.Items[i]
		if grace := pod.DeletionGracePeriodSeconds; grace == nil || *grace > sandboxStopSeconds {
			err := c.Delete(ctx, pod, client.GracePeriodSeconds(sandboxStopSeconds))
			if apierrors.IsNotFound(err) {
				continue
			}
			if err != nil {
				return stopping, fmt.Errorf("stopping pod %s/%s: %w", namespace, pod.Name, err)
			}
		}
		stopping++
	}
	return stopping, nil
}

// sweepPrerequisite removes one prerequisite when it is the operator's own
// and nothing uses it.
func sweepPrerequisite(ctx context.Context, c Client, p prerequisite) (Outcome, error) {
	out := Outcome{Name: p.name}
	crd := &metav1.PartialObjectMetadata{}
	crd.SetGroupVersionKind(schema.GroupVersionKind{Group: "apiextensions.k8s.io", Version: "v1", Kind: "CustomResourceDefinition"})
	err := c.Get(ctx, client.ObjectKey{Name: p.crd}, crd)
	definitionPresent := err == nil
	if err != nil && !apierrors.IsNotFound(err) {
		return out, fmt.Errorf("reading %s's definition %s: %w", p.name, p.crd, err)
	}
	if definitionPresent && !stamped(crd) {
		out.Verdict = KeptForeign
		return out, nil
	}
	leaving, staying, err := usersOf(ctx, c, p, definitionPresent)
	if err != nil {
		return out, err
	}
	// One of ours outweighs any number of someone else's: theirs never holds
	// an uninstall, and ours always does.
	if len(leaving) > 0 {
		out.Verdict = Leaving
		out.Detail = firstAndCount("for %s to go", leaving)
		return out, nil
	}
	if len(staying) > 0 {
		out.Verdict = KeptInUse
		out.Detail = firstAndCount("%s uses it", staying)
		return out, nil
	}
	objs, err := p.manifests()
	if err != nil {
		return out, err
	}
	own, rest := splitOwnResources(objs)
	remaining, err := deleteStamped(ctx, c, own)
	if err != nil {
		return out, err
	}
	if len(remaining) > 0 {
		out.Verdict = Draining
		out.Detail = firstAndCount("its own objects go before its controller: waiting for %s to go", remaining)
		return out, nil
	}
	remaining, err = deleteStamped(ctx, c, removalOrder(rest))
	if err != nil {
		return out, err
	}
	if len(remaining) > 0 {
		out.Verdict = Draining
		out.Detail = firstAndCount("waiting for %s to go", remaining)
		return out, nil
	}
	out.Verdict = Removed
	return out, nil
}

// usersOf names what keeps a prerequisite in place: what is leaving, and
// what stays. Objects of the prerequisite's own kinds speak before pods do,
// so a database is named once, not once per pod. Both lists are read whole:
// the first object found may be another team's, and ours the next.
func usersOf(ctx context.Context, c Client, p prerequisite, definitionPresent bool) (leaving, staying []string, err error) {
	if definitionPresent {
		for _, gvk := range p.instances {
			objs, err := listKind(ctx, c, gvk)
			if err != nil {
				return nil, nil, err
			}
			for i := range objs {
				name := objectName(gvk.Kind, &objs[i])
				if isLeaving(&objs[i]) {
					leaving = append(leaving, name)
				} else {
					staying = append(staying, name)
				}
			}
		}
	}
	if len(leaving) > 0 || !p.databasePods {
		return leaving, staying, nil
	}
	leavingPods, stayingPods, err := databasePods(ctx, c)
	if err != nil {
		return nil, nil, err
	}
	if len(staying) == 0 {
		staying = stayingPods
	}
	return leavingPods, staying, nil
}

// databasePods names every CloudNativePG database's pods: those going with
// their database, and those of a database that stays.
func databasePods(ctx context.Context, c Client) (leaving, staying []string, err error) {
	var pods metav1.PartialObjectMetadataList
	pods.SetGroupVersionKind(schema.GroupVersionKind{Version: "v1", Kind: "PodList"})
	if err := c.List(ctx, &pods, client.HasLabels{cnpgInstanceLabel}); err != nil {
		return nil, nil, fmt.Errorf("listing pods labelled %s: %w", cnpgInstanceLabel, err)
	}
	if len(pods.Items) == 0 {
		return nil, nil, nil
	}
	// Without CloudNativePG's definition there are no Clusters. Nothing is
	// deleted on that answer: these pods still keep what they use.
	clusters, err := listKind(ctx, c, clusterGVK)
	if err != nil && !apierrors.IsNotFound(err) && !isNoKind(err) {
		return nil, nil, err
	}
	stays := map[client.ObjectKey]bool{}
	for i := range clusters {
		stays[client.ObjectKeyFromObject(&clusters[i])] = !isLeaving(&clusters[i])
	}
	for i := range pods.Items {
		pod := &pods.Items[i]
		of := client.ObjectKey{Namespace: pod.Namespace, Name: pod.Labels[cnpgInstanceLabel]}
		if isLeaving(pod) || goesWithItsCluster(pod) && !stays[of] {
			leaving = append(leaving, objectName("pod", pod))
		} else {
			staying = append(staying, objectName("pod", pod))
		}
	}
	return leaving, staying, nil
}

// goesWithItsCluster reports a pod that garbage collection removes once its
// Cluster is gone: one the Cluster owns, or one of CloudNativePG's own Jobs.
// The label alone does not say so. A pooler's pods carry it and outlive the
// database, and so does a pod orphaned on purpose; waiting for either would
// never end.
func goesWithItsCluster(pod client.Object) bool {
	_, ofAJob := pod.GetLabels()[cnpgJobRoleLabel]
	return slices.ContainsFunc(pod.GetOwnerReferences(), func(r metav1.OwnerReference) bool {
		return isKind(r, clusterGVK.Group, clusterGVK.Kind) || ofAJob && isKind(r, "batch", "Job")
	})
}

// isKind reports an owner of the kind, at any version.
func isKind(r metav1.OwnerReference, group, kind string) bool {
	gv, err := schema.ParseGroupVersion(r.APIVersion)
	return err == nil && gv.Group == group && r.Kind == kind
}

// listKind lists every object of a kind some prerequisite declares. A kind
// the cluster does not serve is an error here, not an empty list: beside a
// definition that is there, objects may exist that cannot be read yet, and
// the definition must not go before them.
func listKind(ctx context.Context, c Client, gvk schema.GroupVersionKind) ([]metav1.PartialObjectMetadata, error) {
	var list metav1.PartialObjectMetadataList
	list.SetGroupVersionKind(gvk.GroupVersion().WithKind(gvk.Kind + "List"))
	if err := c.List(ctx, &list); err != nil {
		return nil, fmt.Errorf("listing %s objects: %w", gvk.Kind, err)
	}
	return list.Items, nil
}

// isLeaving reports an object that is on its way out: being deleted, or
// owned by a Stigmer, which is asked only once none exists.
func isLeaving(o client.Object) bool {
	return o.GetDeletionTimestamp() != nil || slices.ContainsFunc(o.GetOwnerReferences(), func(r metav1.OwnerReference) bool {
		return isKind(r, stigmerv1.GroupVersion.Group, "Stigmer")
	})
}

// objectName is an object as a sentence names it.
func objectName(kind string, o client.Object) string {
	if o.GetNamespace() == "" {
		return kind + " " + o.GetName()
	}
	return kind + " " + o.GetNamespace() + "/" + o.GetName()
}

// firstAndCount puts the first name into the sentence and counts the others.
func firstAndCount(sentence string, names []string) string {
	s := fmt.Sprintf(sentence, names[0])
	if more := len(names) - 1; more > 0 {
		s += fmt.Sprintf(", and %d more", more)
	}
	return s
}

// splitOwnResources separates the objects of the kinds a release's own
// definitions declare from everything else in it.
func splitOwnResources(objs []*unstructured.Unstructured) (own, rest []*unstructured.Unstructured) {
	groups := map[string]bool{}
	for _, u := range objs {
		if u.GetKind() == "CustomResourceDefinition" {
			if g, _, _ := unstructured.NestedString(u.Object, "spec", "group"); g != "" {
				groups[g] = true
			}
		}
	}
	for _, u := range objs {
		if u.GetKind() != "CustomResourceDefinition" && groups[u.GroupVersionKind().Group] {
			own = append(own, u)
		} else {
			rest = append(rest, u)
		}
	}
	return own, rest
}

// deleteStamped deletes each stamped object of objs that still exists and
// returns the names of those that remain (deleted, not yet gone).
func deleteStamped(ctx context.Context, c Client, objs []*unstructured.Unstructured) ([]string, error) {
	var remaining []string
	for _, u := range objs {
		obj := &metav1.PartialObjectMetadata{}
		obj.SetGroupVersionKind(u.GroupVersionKind())
		err := c.Get(ctx, client.ObjectKey{Namespace: u.GetNamespace(), Name: u.GetName()}, obj)
		if apierrors.IsNotFound(err) || isNoKind(err) {
			continue
		}
		if err != nil {
			return remaining, fmt.Errorf("reading %s %s: %w", u.GetKind(), u.GetName(), err)
		}
		if !stamped(obj) {
			// Shared with someone else's install (a namespace both use).
			continue
		}
		remaining = append(remaining, objectName(u.GetKind(), obj))
		if obj.DeletionTimestamp != nil {
			continue
		}
		if err := c.Delete(ctx, obj, client.PropagationPolicy(metav1.DeletePropagationBackground)); err != nil && !apierrors.IsNotFound(err) {
			return remaining, fmt.Errorf("deleting %s %s: %w", u.GetKind(), u.GetName(), err)
		}
	}
	return remaining, nil
}

// stamped reports whether this operator applied the object.
func stamped(o client.Object) bool {
	return o.GetLabels()[render.ManagedByLabel] == render.ManagedByValue
}

// isNoKind reports an error for a kind the cluster no longer serves (its
// definition is already gone), which means its objects are gone too.
func isNoKind(err error) bool {
	return err != nil && meta.IsNoMatchError(err)
}

// removalOrder takes down what depends on the rest first: webhooks, then
// definitions, then cluster roles, then namespaced objects, then
// namespaces.
func removalOrder(objs []*unstructured.Unstructured) []*unstructured.Unstructured {
	rank := map[string]int{
		"MutatingWebhookConfiguration": 0, "ValidatingWebhookConfiguration": 0,
		"CustomResourceDefinition": 1,
		"ClusterRole":              2, "ClusterRoleBinding": 2,
		"Namespace": 4,
	}
	r := func(u *unstructured.Unstructured) int {
		if v, ok := rank[u.GetKind()]; ok {
			return v
		}
		return 3
	}
	out := append([]*unstructured.Unstructured(nil), objs...)
	slices.SortStableFunc(out, func(a, b *unstructured.Unstructured) int { return r(a) - r(b) })
	return out
}

// Direct pairs the API server reader with a client's writes.
type Direct struct {
	client.Reader
	client.Writer
	client.StatusClient
}

// withdrawAPIAccess removes the label that admitted a Stigmer's namespace to
// Agent Substrate's API, from every namespace where this operator's field
// manager set it. A label someone else set stays: an empty apply under the
// manager drops only what the manager owns.
func withdrawAPIAccess(ctx context.Context, c Client) (Outcome, error) {
	out := Outcome{Name: "Agent Substrate's API access label", Verdict: Removed}
	var namespaces metav1.PartialObjectMetadataList
	namespaces.SetGroupVersionKind(schema.GroupVersionKind{Version: "v1", Kind: "NamespaceList"})
	if err := c.List(ctx, &namespaces, client.HasLabels{substrate.APIAccessLabel}); err != nil {
		return out, fmt.Errorf("listing namespaces labelled %s: %w", substrate.APIAccessLabel, err)
	}
	for i := range namespaces.Items {
		ns := &namespaces.Items[i]
		if !slices.ContainsFunc(ns.ManagedFields, func(f metav1.ManagedFieldsEntry) bool {
			return f.Manager == render.SubstrateAccessFieldManager
		}) {
			continue
		}
		empty := &unstructured.Unstructured{}
		empty.SetAPIVersion("v1")
		empty.SetKind("Namespace")
		empty.SetName(ns.Name)
		if err := c.Patch(ctx, empty, client.Apply, client.FieldOwner(render.SubstrateAccessFieldManager), client.ForceOwnership); err != nil {
			return out, fmt.Errorf("withdrawing %s from namespace %s: %w", substrate.APIAccessLabel, ns.Name, err)
		}
		out.Detail = "namespace " + ns.Name
	}
	return out, nil
}
