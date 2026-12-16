// The condition on the operator's own Deployment that says whether it can be
// uninstalled now (api/v1/safe_to_uninstall.go): what each sweep makes it,
// and how it is written.
//
// Uninstalling Stigmer takes two steps, deleting the Stigmer and then
// uninstalling the operator, and uninstalling before the janitor is done
// strands what is left. The Deployment is the one object that is always
// there to be asked in between, `kubectl wait` reads a condition on it, and
// Kubernetes' Deployment controller carries a condition it does not know
// from one status to the next. Conditions merge by type, so writing this one
// touches none of Kubernetes'.
//
// Every write is for someone waiting, never for the operator itself: it is
// made only when something changed, and one that fails is logged and made
// again on the next pass. It never holds an install up.

package janitor

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
	"github.com/stigmer/stigmer/deploy/operator/internal/render"
	"github.com/stigmer/stigmer/deploy/operator/internal/singleton"
)

// answer is what the condition says.
type answer struct {
	status  corev1.ConditionStatus
	reason  string
	message string
}

// conditionAfter is the answer one sweep gives.
func (j *Janitor) conditionAfter(stigmers []stigmerv1.Stigmer, outcomes []Outcome, err error) answer {
	switch {
	case err != nil:
		// Even after a True: a sweep can start removing something and then
		// keep failing, and a True left standing would call that finished.
		return answer{corev1.ConditionUnknown, stigmerv1.ReasonSweepFailed,
			fmt.Sprintf("the last sweep failed and is tried again every %d seconds: %v", int(j.every/time.Second), err)}
	case len(stigmers) > 0:
		return stigmerExists(stigmers)
	case !Done(outcomes):
		return answer{corev1.ConditionFalse, stigmerv1.ReasonCleaningUp, waitingFor(outcomes)}
	default:
		return answer{corev1.ConditionTrue, stigmerv1.ReasonNothingToCleanUp, staying(outcomes)}
	}
}

func stigmerExists(stigmers []stigmerv1.Stigmer) answer {
	name := stigmers[0].Namespace + "/" + stigmers[0].Name
	message := fmt.Sprintf("Stigmer %s exists; delete it first", name)
	switch more := len(stigmers) - 1; {
	case more > 0:
		message = fmt.Sprintf("Stigmer %s and %d more exist; delete them first", name, more)
	case stigmers[0].DeletionTimestamp != nil:
		message = fmt.Sprintf("Stigmer %s is still being deleted", name)
	}
	return answer{corev1.ConditionFalse, stigmerv1.ReasonStigmerExists, message}
}

// waitingFor says what the cleanup is at: the first piece that is not
// finished, because the ones after it wait for it.
func waitingFor(outcomes []Outcome) string {
	for _, o := range outcomes {
		switch o.Verdict {
		case Leaving:
			return fmt.Sprintf("%s waits %s", o.Name, o.Detail)
		case Draining:
			return fmt.Sprintf("removing %s: %s", o.Name, o.Detail)
		}
	}
	return ""
}

// staying says what a finished cleanup left, and who uses it.
func staying(outcomes []Outcome) string {
	var stays []string
	for _, o := range outcomes {
		if o.Verdict == KeptInUse {
			stays = append(stays, fmt.Sprintf("%s stays: %s", o.Name, o.Detail))
		}
	}
	if len(stays) == 0 {
		return "nothing the operator installed remains"
	}
	return strings.Join(stays, "; ")
}

// write puts the answer on every operator Deployment in the operator's
// namespace, where it says something else. They share one leader election,
// so one answer is true of all. The caller holds the lock.
func (j *Janitor) write(ctx context.Context, a answer) {
	if j.namespace == "" {
		return
	}
	j.written = ""
	// Read each time, so a condition someone removed comes back.
	var deployments appsv1.DeploymentList
	if err := j.client.List(ctx, &deployments, client.InNamespace(j.namespace),
		client.MatchingLabels{singleton.OperatorLabel: singleton.OperatorLabelValue}); err != nil {
		logf.FromContext(ctx).Info("could not read the operator's Deployment to say whether it is safe to uninstall; retrying", "reason", err.Error())
		return
	}
	for i := range deployments.Items {
		if err := j.writeOn(ctx, &deployments.Items[i], a); err != nil {
			logf.FromContext(ctx).Info("could not write on the operator's Deployment whether it is safe to uninstall; retrying",
				"deployment", deployments.Items[i].Name, "reason", err.Error())
			return
		}
	}
	j.written = a.reason
}

func (j *Janitor) writeOn(ctx context.Context, d *appsv1.Deployment, a answer) error {
	now := metav1.Now()
	next := appsv1.DeploymentCondition{
		Type: stigmerv1.ConditionSafeToUninstall, Status: a.status, Reason: a.reason, Message: a.message,
		LastUpdateTime: now, LastTransitionTime: now,
	}
	for _, c := range d.Status.Conditions {
		if c.Type != next.Type || c.Status != next.Status {
			continue
		}
		if c.Reason == next.Reason && c.Message == next.Message {
			return nil
		}
		next.LastTransitionTime = c.LastTransitionTime
	}
	// Only our condition is in the patch, so it cannot carry an old copy of
	// one the Deployment controller has changed since the read.
	body, err := json.Marshal(map[string]any{"status": map[string]any{"conditions": []appsv1.DeploymentCondition{next}}})
	if err != nil {
		return err
	}
	err = j.client.Status().Patch(ctx, d, client.RawPatch(types.StrategicMergePatchType, body), client.FieldOwner(render.FieldManager))
	return client.IgnoreNotFound(err)
}
