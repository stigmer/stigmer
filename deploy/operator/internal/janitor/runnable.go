// The janitor's loop: a pass on every tick while this operator leads, so a
// Stigmer deleted while the operator was down is cleaned up when it comes
// back, and a draining prerequisite is swept again until it is gone. Each
// pass sweeps, logs, and then writes the condition on the operator's own
// Deployment (signal.go). A sweep with nothing to do logs nothing; a sweep
// whose verdicts changed logs them once, at info level, in words.
//
// Passes and the controller's walks never overlap: one mutex holds both. A
// walk installs what a sweep looks for, so a sweep beside one could find
// nothing, while the walk went on installing for a Stigmer already deleted,
// and the condition would say it is safe to uninstall with something left
// behind. Worse, a sweep that has already found no Stigmer goes on to remove
// what a walk for a newly declared one is installing, and the new database
// never takes a backup: so the lock holds the whole sweep, not just the
// condition it writes. The cost is that a walk waits for at most one sweep,
// and a sweep for at most one walk.

package janitor

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/manager"

	stigmerv1 "github.com/stigmer/stigmer/deploy/operator/api/v1"
)

// Janitor sweeps, and says on the operator's Deployment whether the operator
// can be uninstalled.
type Janitor struct {
	client Client
	// namespace is the operator's own, "" outside a cluster.
	namespace string
	every     time.Duration

	// mu holds a pass or a controller's walk, and guards what follows.
	mu sync.Mutex
	// written is the reason last written to every operator Deployment, ""
	// before the first write and after one that failed.
	written string
	// said is the summary last logged.
	said string
}

// New is the janitor of the operator in namespace ("" outside a cluster,
// where there is no Deployment to write to), sweeping every so often.
func New(c Client, namespace string, every time.Duration) *Janitor {
	return &Janitor{client: c, namespace: namespace, every: every}
}

// Runnable passes every interval; the manager runs it only on the leader.
func (j *Janitor) Runnable() manager.RunnableFunc {
	return func(ctx context.Context) error {
		ctx = logf.IntoContext(ctx, logf.FromContext(ctx).WithName("janitor"))
		ticker := time.NewTicker(j.every)
		defer ticker.Stop()
		for {
			j.Pass(ctx)
			select {
			case <-ctx.Done():
				return nil
			case <-ticker.C:
			}
		}
	}
}

// Pass sweeps once, logs what changed, and writes the condition. The log
// comes first, so whoever the condition wakes finds the log complete.
func (j *Janitor) Pass(ctx context.Context) {
	j.mu.Lock()
	defer j.mu.Unlock()
	log := logf.FromContext(ctx)
	stigmers, outcomes, err := Sweep(ctx, j.client)
	switch {
	case err != nil:
		// Retried on the next tick; an API hiccup is not an error worth
		// paging on.
		log.Info("sweep failed, retrying", "reason", err.Error())
	case len(stigmers) == 0:
		// Say every change, and the sweep that finishes a cleanup; stay
		// quiet while there was never anything to do.
		if summary := summarize(outcomes); summary != j.said && (j.said != "" || !nothingToDo(outcomes)) {
			log.Info("cleaned up after the last Stigmer", "verdicts", summary)
			j.said = summary
		}
	}
	j.write(ctx, j.conditionAfter(stigmers, outcomes, err))
}

// HoldForWalk is called by the controller before it installs anything for a
// Stigmer. It waits for a sweep that began before, withdraws a condition
// that says the operator can be uninstalled, and keeps the janitor out until
// the walk calls done. The condition is judged under the lock: judged before
// it, a sweep already running could still write True over the new Stigmer.
//
// exists is false, with nothing held, when the Stigmer was deleted while the
// walk waited: whoever deleted it may have read the True that stood until
// now, and uninstalled on it, so nothing may be installed any more. It is
// read after the condition is withdrawn, so a delete that comes later finds
// no True to act on. The next pass puts the condition right again.
func (j *Janitor) HoldForWalk(ctx context.Context, st *stigmerv1.Stigmer) (done func(), exists bool, err error) {
	j.mu.Lock()
	if j.written != stigmerv1.ReasonStigmerExists {
		j.write(ctx, stigmerExists([]stigmerv1.Stigmer{*st}))
	}
	var now stigmerv1.Stigmer
	err = j.client.Get(ctx, client.ObjectKeyFromObject(st), &now)
	if err != nil || now.UID != st.UID || now.DeletionTimestamp != nil {
		j.mu.Unlock()
		return nil, false, client.IgnoreNotFound(err)
	}
	return j.mu.Unlock, true, nil
}

func summarize(outcomes []Outcome) string {
	parts := make([]string, 0, len(outcomes))
	for _, o := range outcomes {
		part := fmt.Sprintf("%s: %s", o.Name, o.Verdict)
		if o.Detail != "" {
			part += " (" + o.Detail + ")"
		}
		parts = append(parts, part)
	}
	return strings.Join(parts, "; ")
}

// nothingToDo reports a sweep that found nothing of the operator's: every
// prerequisite removed or someone else's, with no detail to tell.
func nothingToDo(outcomes []Outcome) bool {
	for _, o := range outcomes {
		if o.Verdict != Removed && o.Verdict != KeptForeign || o.Detail != "" {
			return false
		}
	}
	return true
}
