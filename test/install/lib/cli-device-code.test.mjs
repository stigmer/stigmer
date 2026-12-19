// Holds the install layer's one restatement of the CLI's device sign-in
// lines (lib/cli-device-code.mjs) to what the CLI prints: its own test's
// exact lines (client-apps/cli/src/auth/__tests__/login.test.ts), a hosted
// tenant's lettered code as a coding agent's command printed it on
// production (2026-12-08, stigmer/stigmer#3720), the local issuer's hex
// code, and a CLI line with no complete address; each code read once, in
// order.

import assert from "node:assert/strict";
import { test } from "node:test";

import { DEVICE_CODE, deviceCodes } from "./cli-device-code.mjs";

test("the CLI's own device lines are read: the address, the code and the complete address", () => {
  const printed = [
    "To sign in, open http://127.0.0.1:9000/activate and enter ABCD-EFGH",
    "or open http://127.0.0.1:9000/activate?user_code=ABCD-EFGH",
    "The code works for 10 minutes. Waiting...",
  ].join("\n");
  assert.deepEqual(deviceCodes(printed), [
    {
      uri: "http://127.0.0.1:9000/activate",
      code: "ABCD-EFGH",
      complete: "http://127.0.0.1:9000/activate?user_code=ABCD-EFGH",
    },
  ]);
  assert.equal(DEVICE_CODE.exec(printed)?.[2], "ABCD-EFGH");
});

test("a hosted tenant's lettered code, as a coding agent's command printed it, is read once", () => {
  const printed = [
    "Error: Not authenticated",
    "",
    "Please sign in:",
    "  stigmer auth login",
    "To sign in, open https://id.stigmer.ai/activate and enter VXRD-VVCJ",
    "or open https://id.stigmer.ai/activate?user_code=VXRD-VVCJ",
    "The code works for 15 minutes. Waiting...",
    "",
    "[killed]",
    "To sign in, open https://id.stigmer.ai/activate and enter VXRD-VVCJ",
    "To sign in, open https://id.stigmer.ai/activate and enter QRLN-JKDM",
    "or open https://id.stigmer.ai/activate?user_code=QRLN-JKDM",
  ].join("\n");
  assert.deepEqual(
    deviceCodes(printed).map(({ code, complete }) => [code, complete]),
    [
      ["VXRD-VVCJ", "https://id.stigmer.ai/activate?user_code=VXRD-VVCJ"],
      ["QRLN-JKDM", "https://id.stigmer.ai/activate?user_code=QRLN-JKDM"],
    ],
  );
});

test("the local issuer's hex code with no complete address gets the code added to the address", () => {
  assert.deepEqual(
    deviceCodes(
      "To sign in, open http://127.0.0.1:9000/activate and enter 0A1B-C2D3\nThe code works for 10 minutes. Waiting...\n",
    ),
    [
      {
        uri: "http://127.0.0.1:9000/activate",
        code: "0A1B-C2D3",
        complete: "http://127.0.0.1:9000/activate?user_code=0A1B-C2D3",
      },
    ],
  );
  assert.equal(
    deviceCodes(
      "To sign in, open https://idp.test/device?realm=a and enter WXYZ-1234",
    )[0].complete,
    "https://idp.test/device?realm=a&user_code=WXYZ-1234",
  );
});

test("text with no device line, or a code in another shape, holds no sign-in", () => {
  assert.deepEqual(deviceCodes(""), []);
  assert.deepEqual(deviceCodes("Logged in as dana@example.com"), []);
  assert.deepEqual(
    deviceCodes(
      "To sign in, open https://id.stigmer.ai/activate and enter abcd-efgh",
    ),
    [],
  );
});
