// Unit tests for the loopback callback server (auth/callback-server.ts).
//
// The browser's request for the callback is held until the sign-in answers
// it, so the page can tell the truth about how the sign-in ended. Pinned
// here: the held request gets exactly the page the caller answers, once; a
// request still held when the server shuts down (the caller threw, or gave
// up) gets the error page rather than a tab left waiting; a second callback
// is told nothing is waiting; a callback that already says it failed is
// answered at once and rejects the wait; the wait's timeout still ends
// the sign-in when no browser comes back; a browser that leaves while the
// sign-in finishes never holds up the shutdown; and a reload of the same
// callback takes over the page the sign-in answers.

import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "../../__test-utils__/ports.js";
import { CliExitError } from "../../errors/index.js";
import { CallbackServer } from "../callback-server.js";

const PATH = "/auth/callback";
let server: CallbackServer | undefined;

afterEach(async () => {
  await server?.shutdown();
  server = undefined;
});

async function started(): Promise<CallbackServer> {
  server = new CallbackServer([await freePort()], PATH);
  await server.start();
  return server;
}

describe("CallbackServer", () => {
  it("holds the browser's request until the sign-in answers it, then sends that page once", async () => {
    const s = await started();
    const waiting = s.waitForCallback(5_000);
    const browser = fetch(`${s.redirectUri}?code=c1&state=s1`).then((r) => r.text());

    const callback = await waiting;
    expect(callback).toMatchObject({ code: "c1", state: "s1" });
    let arrived = false;
    void browser.then(() => {
      arrived = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(arrived).toBe(false);

    callback.answer("<p>the truth</p>");
    callback.answer("<p>a second answer is ignored</p>");
    expect(await browser).toBe("<p>the truth</p>");
  });

  it("answers a request still held at shutdown with the error page, so no tab is left waiting", async () => {
    const s = await started();
    const waiting = s.waitForCallback(5_000);
    const browser = fetch(`${s.redirectUri}?code=c1&state=s1`).then((r) => r.text());
    await waiting;

    await s.shutdown();
    server = undefined;

    const page = await browser;
    expect(page).toContain("Sign-in didn't finish");
    expect(page).toContain("The terminal stopped before the sign-in finished.");
    expect(page).not.toContain("signed in to the Stigmer CLI");
  });

  it("shuts down at once when the browser left before the sign-in answered", async () => {
    const s = await started();
    const waiting = s.waitForCallback(5_000);
    const tab = new AbortController();
    const browser = fetch(`${s.redirectUri}?code=c1&state=s1`, { signal: tab.signal }).catch(() => "closed");
    const callback = await waiting;
    tab.abort();
    await browser;
    await new Promise((resolve) => setTimeout(resolve, 50));

    callback.answer("<p>the truth</p>");
    const ended = await Promise.race([
      s.shutdown().then(() => "shut down"),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 2_000)),
    ]);
    server = undefined;
    expect(ended).toBe("shut down");
  });

  it("gives a reload of the same callback the page the sign-in answers", async () => {
    const s = await started();
    const waiting = s.waitForCallback(5_000);
    const tab = new AbortController();
    const first = fetch(`${s.redirectUri}?code=c1&state=s1`, { signal: tab.signal }).catch(() => "closed");
    const callback = await waiting;
    tab.abort();
    await first;
    await new Promise((resolve) => setTimeout(resolve, 50));

    const reload = fetch(`${s.redirectUri}?code=c1&state=s1`).then((r) => r.text());
    await new Promise((resolve) => setTimeout(resolve, 50));
    callback.answer("<p>the truth</p>");
    expect(await reload).toBe("<p>the truth</p>");

    const afterwards = await fetch(`${s.redirectUri}?code=c1&state=s1`).then((r) => r.text());
    expect(afterwards).toBe("<p>the truth</p>");
  });

  it("tells a second callback that nothing is waiting for it", async () => {
    const s = await started();
    const waiting = s.waitForCallback(5_000);
    void fetch(`${s.redirectUri}?code=c1&state=s1`);
    await waiting;

    const second = await fetch(`${s.redirectUri}?code=c2&state=s2`).then((r) => r.text());
    expect(second).toContain("This sign-in isn't waiting in your terminal.");
  });

  it("answers a provider's refusal at once and ends the wait with it", async () => {
    const s = await started();
    const ended = s.waitForCallback(5_000).catch((e: unknown) => e);
    const page = await fetch(`${s.redirectUri}?error=access_denied&error_description=nope`).then((r) => r.text());

    expect(String(await ended)).toMatch(/access_denied — nope/);
    expect(page).toContain("You cancelled the sign-in.");
    expect(page).toContain("access_denied: nope");
  });

  it("answers a callback with no code at once and ends the wait", async () => {
    const s = await started();
    const ended = s.waitForCallback(5_000).catch((e: unknown) => e);
    const page = await fetch(`${s.redirectUri}?state=s1`).then((r) => r.text());

    expect(String(await ended)).toMatch(/did not contain an authorization code/);
    expect(page).toContain("The sign-in page came back without a code.");
  });

  it("ends the sign-in when no browser comes back in time", async () => {
    const s = await started();
    const err = await s.waitForCallback(20).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliExitError);
    expect((err as CliExitError).message).toMatch(/wasn't finished in the browser in time/);
  });

  it("answers any other address with the holding page", async () => {
    const s = await started();
    const page = await fetch(`http://127.0.0.1:${s.port}/`).then((r) => r.text());
    expect(page).toContain("Finish signing in on the page your terminal opened.");
  });
});
