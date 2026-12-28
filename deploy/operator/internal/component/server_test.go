// Pin the rollout boundary independently of pod availability. A runner
// sharing the server pod may still be starting when the server is ready.
package component

import (
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"

	"github.com/stigmer/stigmer/deploy/operator/internal/render"
	"github.com/stigmer/stigmer/deploy/operator/internal/version"
)

func TestServerRollout(t *testing.T) {
	d := &appsv1.Deployment{}
	d.Generation = 2
	d.Spec.Template.Spec.Containers = []corev1.Container{{Name: render.ServerContainer, Image: "server:old"}}
	d.Status = appsv1.DeploymentStatus{ObservedGeneration: 2, Replicas: 1, UpdatedReplicas: 1, AvailableReplicas: 1}
	if serverRolledOut(nil) || serverRolledOut(d) {
		t.Fatal("the old image cannot serve the new version")
	}
	d.Spec.Template.Spec.Containers[0].Image = "server:" + version.Stigmer
	d.Status.ObservedGeneration = 1
	if serverRolledOut(d) {
		t.Fatal("the controller has not observed the change")
	}
	d.Status.ObservedGeneration = 2
	d.Status.UpdatedReplicas = 0
	if serverRolledOut(d) {
		t.Fatal("only the old pod is available")
	}
	d.Status.UpdatedReplicas = 1
	d.Status.Replicas = 2
	if serverRolledOut(d) {
		t.Fatal("the available replica could be the old one")
	}
	d.Status.Replicas = 1
	d.Status.AvailableReplicas = 0
	if !serverRolledOut(d) {
		t.Fatal("the runner must not gate the updated server")
	}
}
