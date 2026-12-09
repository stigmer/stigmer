/**
 * The CLI's device sign-in lines, restated once for the install layer, which
 * imports no CLI source: `stigmer auth login --device` prints
 * `To sign in, open <uri> and enter <code>`, then `or open <complete uri>`
 * when the issuer gives one (client-apps/cli/src/auth/device.ts,
 * `deviceInstructions`, held by its own test in
 * client-apps/cli/src/auth/__tests__/login.test.ts).
 *
 * The code's alphabet covers both issuers the install layer meets: the local
 * issuer's codes are hex (test/support/src/local-oidc-issuer.ts), a hosted
 * tenant's are letters (Auth0's `VXRD-VVCJ`).
 *
 * Read by the sign-in smokes (smoke-cli-sign-in.mjs, smoke-operator.mjs) and
 * by the coding-agent door (lib/door-target.mjs `deviceSignIns`), which
 * answers a code the CLI printed to a coding agent as a person would.
 *
 * Plain node, no dependencies, like its neighbours.
 */

/** The first device line: the address to open (1) and the code to enter (2). */
export const DEVICE_CODE =
  /To sign in, open (\S+) and enter ([A-Z0-9]{4}-[A-Z0-9]{4})/;

/** The second device line, when the issuer gives a complete address: the address carrying the code (1). */
const DEVICE_COMPLETE = /^or open (\S+)/;

/**
 * Each device sign-in `text` holds, in order and once per code: the address
 * (`uri`), the code, and the address to open with the code already in it
 * (`complete`: the CLI's `or open` line on the line after, or `uri` with
 * `?user_code=<code>`, as a person types it). Pure.
 * @returns {{ uri: string, code: string, complete: string }[]}
 */
export function deviceCodes(text) {
  const found = new Map();
  const lines = String(text).split("\n");
  lines.forEach((line, at) => {
    const printed = DEVICE_CODE.exec(line);
    if (printed === null || found.has(printed[2])) return;
    const [, uri, code] = printed;
    const named = DEVICE_COMPLETE.exec((lines[at + 1] ?? "").trim())?.[1];
    const complete =
      named !== undefined && named.includes(code)
        ? named
        : `${uri}${uri.includes("?") ? "&" : "?"}user_code=${code}`;
    found.set(code, { uri, code, complete });
  });
  return [...found.values()];
}
