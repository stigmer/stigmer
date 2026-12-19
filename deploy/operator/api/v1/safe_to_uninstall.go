// The condition the operator keeps on its own Deployment, which says whether
// the operator can be uninstalled now.
//
// It is not on the Stigmer, because the question is asked once the Stigmer
// is deleted, and it is not one of its ComponentReasons, because it says
// nothing about a component. People wait on it by name between the two steps
// of an uninstall (`kubectl wait --for=condition=stigmer.ai/SafeToUninstall`),
// so its type and its reasons never change once released. The domain in front
// of the type is Kubernetes' convention for a condition on an object someone
// else defines. internal/janitor writes it.

package v1

// ConditionSafeToUninstall is True when nothing the operator installed is
// left for it to remove, False while a Stigmer exists or a cleanup runs, and
// Unknown while the operator cannot tell.
const ConditionSafeToUninstall = "stigmer.ai/SafeToUninstall"

const (
	// ReasonStigmerExists (False): a Stigmer exists, one being deleted
	// included. Delete it first.
	ReasonStigmerExists = "StigmerExists"
	// ReasonCleaningUp (False): the operator is removing what it installed,
	// or waits for what still uses it to go.
	ReasonCleaningUp = "CleaningUp"
	// ReasonSweepFailed (Unknown): the last look at the cluster failed, and
	// is tried again.
	ReasonSweepFailed = "SweepFailed"
	// ReasonNothingToCleanUp (True): nothing of the operator's is left to
	// remove. What someone else still uses stays, and the message names it.
	ReasonNothingToCleanUp = "NothingToCleanUp"
)
