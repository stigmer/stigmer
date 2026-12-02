// Holds the hermetic stage's stand-in for the console's sign-in callback
// (lib/hermetic-stage.mjs, handBackOf): the login page's redirect carries
// either a code or an error with the sign-in's state, and the stand-in hands
// the server exactly what the console's page would (`handBackSignIn`: the
// state with one answer), or nothing for a request that is not an answer.

import assert from "node:assert/strict";
import { test } from "node:test";

import { SIGN_IN_CALLBACK_PATH, handBackOf } from "./hermetic-stage.mjs";

test("hands back a code with its state, as the console's callback page does", () => {
  assert.deepEqual(handBackOf(new URLSearchParams("code=mock-authorization-code-1&state=st_1")), {
    state: "st_1",
    code: "mock-authorization-code-1",
  });
});

test("hands back a refusal in the login page's own words", () => {
  assert.deepEqual(handBackOf(new URLSearchParams("error=access_denied&error_description=The+person+said+no&state=st_1")), {
    state: "st_1",
    error: "access_denied",
    errorDescription: "The person said no",
  });
});

test("hands back nothing without a state, or without a code or an error", () => {
  assert.equal(handBackOf(new URLSearchParams("code=c")), undefined);
  assert.equal(handBackOf(new URLSearchParams("state=st_1")), undefined);
});

test("answers on the console's own callback path", () => {
  assert.equal(SIGN_IN_CALLBACK_PATH, "/auth/oauth/callback");
});
