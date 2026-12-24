# Embedded prerequisites

The operator binary carries these files, so an install needs no network path to
GitHub or a chart repository, and a given operator version always installs the
same prerequisites.

| File                              | What it is                                                                                                                                                                                                                                                                                                                                                                                   | Where it comes from                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `cloudnative-pg/release.yaml`     | CloudNativePG's release manifest: its definitions, its controller in `cnpg-system`, its webhooks and roles. Installed when the cluster has no CloudNativePG and `spec.prerequisites.postgresOperator` is `auto`.                                                                                                                                                                             | `https://github.com/cloudnative-pg/cloudnative-pg/releases`, at `CLOUDNATIVE_PG_VERSION` in the module's `Makefile`           |
| `barman-cloud/manifest.yaml`      | CloudNativePG's Barman Cloud plugin release manifest: its `ObjectStore` definition, its controller in `cnpg-system`, and the cert-manager Issuer and Certificates its TLS uses. Installed when a bucket is declared, cert-manager is present and `spec.prerequisites.postgresBackupPlugin` is `auto`.                                                                                        | `https://github.com/cloudnative-pg/plugin-barman-cloud/releases`, at `BARMAN_CLOUD_PLUGIN_VERSION` in the module's `Makefile` |
| `temporal/temporal-<version>.tgz` | Temporal's own Helm chart, rendered in memory for the bundled Temporal. Its `appVersion` is the Temporal server version `docker-compose.yml` runs, and the Compose parity test holds the two equal.                                                                                                                                                                                          | `https://github.com/temporalio/helm-charts/releases`, at `TEMPORAL_CHART_VERSION` in the module's `Makefile`                  |
| `agent-sandbox/sandbox.yaml`      | agent-sandbox's core release manifest: its `Sandbox` definitions, its controller in `agent-sandbox-system` and its roles. Installed when `spec.sandboxes.driver` is `agentSandbox`, the cluster has no agent-sandbox and `spec.prerequisites.agentSandbox` is `auto`. Its version is the one the server's agent-sandbox driver is tested against.                                            | `https://github.com/kubernetes-sigs/agent-sandbox/releases`, at `AGENT_SANDBOX_VERSION` in the module's `Makefile`            |
| `substrate/`                      | Agent Substrate's install files (its namespace, definitions, roles, admission policy, gVisor SandboxConfig, pod-certificate controller, bundled Postgres and its setup script, control plane and network policies) and `images.yaml`, every image they run pinned by its multi-arch digest. `internal/substrate/install` reads and patches them when `spec.sandboxes.driver` is `substrate`. | `https://github.com/agent-substrate/substrate` at the tag `SUBSTRATE_VERSION` in the module's `Makefile` names                |

All five are vendored unmodified. To move one, change its version in the
`Makefile`, run `make vendor-cloudnative-pg`, `make vendor-barman-cloud-plugin`,
`make vendor-temporal-chart`, `make vendor-agent-sandbox` or
`make vendor-substrate` in `deploy/operator`, and run the module's tests and the
operator's install test: a new Temporal chart must still render the stores, the
namespace and the images the tests assert, and a new Substrate release must keep
every anchor `internal/substrate/install` patches, which its unit tests check,
and the server's Substrate driver must run against it: its major, and its minor
equal to the driver's or one ahead, the driver's served range
(`TestTheReleaseMatchesTheServerAndTheMakefile`). An object the new release no
longer installs goes on `internal/substrate/install`'s retired list, so the
janitor still removes it from a cluster installed at the old one.
