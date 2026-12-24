/**
 * The Agent Substrate release this server's stubs are generated from,
 * named once beside them (gen/, from the tag in
 * ../../../buf.gen.substrate.yaml; a test holds the two equal), and the
 * control-plane releases the server runs against.
 *
 * Substrate orders a minor upgrade with its clients last: "old
 * `ate-controller` and clients talk to a new `ate-api-server`", and a
 * client newer than its API server is not supported (Substrate's
 * docs/reference/version-skew-policy.md, "Supported version skew", at
 * v1.1.0). This server is such a client, so it runs against a control
 * plane at its stubs' minor release or the next one (v1.1.x or v1.2.x for
 * v1.1.0 stubs), and never against an older one. The cluster moves first;
 * the stubs follow once every control plane the server meets has moved.
 *
 * Substrate has no version call, so a server and a control plane outside
 * that range learn of each other only by a refused call: gRPC answers a
 * service or method the control plane does not serve with UNIMPLEMENTED
 * ("unknown service …", "unknown method …"), and an API server refuses a
 * field it does not know with INVALID_ARGUMENT ("unknown field with
 * protobuf tag N"), as an older one does the guards this server sends on
 * a suspend, a resume and a revert. The gateway names the served range in
 * both errors (gateway.ts, SubstrateReleaseError), so the operator is told
 * which releases to install.
 */
export const SUBSTRATE_RELEASE = "v1.1.0";

/**
 * The control-plane releases a server with stubs at `release` runs
 * against, in the words the error and the operator guide use: its minor
 * and the next, any patch ("v1.1.x or v1.2.x" for "v1.1.0").
 */
export function servedSubstrateReleases(
  release: string = SUBSTRATE_RELEASE,
): string {
  const parts = /^v(\d+)\.(\d+)\.\d+$/.exec(release);
  if (parts === null) {
    throw new Error(
      `Agent Substrate release ${release} is not a vMAJOR.MINOR.PATCH tag`,
    );
  }
  const major = parts[1] ?? "";
  const minor = Number(parts[2]);
  return `v${major}.${minor}.x or v${major}.${minor + 1}.x`;
}
