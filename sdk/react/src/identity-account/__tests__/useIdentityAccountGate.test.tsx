/**
 * Pins the behaviour of `useIdentityAccountGate` — the console's first-sign-in
 * gate — so the hook can delegate its whoAmI → NOT_FOUND → provisionMyAccount
 * machine to `@stigmer/client`'s `ensureMyIdentityAccount`
 * without changing what any consumer observes. Written green against the
 * hook as it stood before the delegation; it must stay green after.
 *
 * The states and transitions it holds to:
 *
 *   checking ─ whoAmI answers ────────────────────────────▶ ready(account)
 *   checking ─ whoAmI NOT_FOUND ─▶ provisioning ─ answers ─▶ ready(account)
 *   checking ─ whoAmI other error ────────────────────────▶ error(message)
 *   provisioning ─ provisionMyAccount fails ──────────────▶ error(message)
 *   error ─ retry() ──────────────────────────────────────▶ checking (again)
 *   error ─ startSeparateAccount() ─▶ provisioning ─ answers ─▶ ready(account)
 *   isEnabled: false ─────────────────────────────────────▶ ready (bypassed)
 *
 * and one invariant a delegation could silently break: a `retry()` issued
 * while an earlier attempt is in flight discards that attempt's outcome,
 * whichever RPC it was waiting on.
 */
import { Code } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import {
  IdentityAccountSchema,
  type IdentityAccount,
} from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { StigmerError } from "@stigmer/client";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StigmerContext } from "@stigmer/react-core";
import { useIdentityAccountGate } from "../useIdentityAccountGate";

const EXISTING: IdentityAccount = create(IdentityAccountSchema, {
  metadata: { id: "ida_existing" },
  spec: { idpId: "auth0|existing" },
});
const CREATED: IdentityAccount = create(IdentityAccountSchema, {
  metadata: { id: "ida_created" },
  spec: { idpId: "auth0|created" },
});

const notFound = () =>
  new StigmerError(
    "not-found",
    "Identity account not found for the authenticated user",
    Code.NotFound,
  );

/** A promise whose settlement the test controls. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Renders the gate and exposes its state via data attributes; click = retry. */
function GateProbe({ isEnabled }: { isEnabled: boolean }) {
  const { state, retry, startSeparateAccount } = useIdentityAccountGate({ isEnabled });
  return (
    <>
    <button type="button" data-testid="separate" onClick={startSeparateAccount} />
    <button
      type="button"
      data-testid="probe"
      data-status={state.status}
      data-account={
        state.status === "ready" ? (state.account?.metadata?.id ?? "") : ""
      }
      data-message={state.status === "error" ? state.message : ""}
      data-error-name={state.status === "error" ? state.error.name : ""}
      data-error-category={state.status === "error" && state.error instanceof StigmerError ? state.error.code : ""}
      onClick={retry}
    />
    </>
  );
}

function withClient(client: unknown, isEnabled = true) {
  return render(
    <StigmerContext.Provider value={client as never}>
      <GateProbe isEnabled={isEnabled} />
    </StigmerContext.Provider>,
  );
}

const probe = () => screen.getByTestId("probe");
const status = () => probe().getAttribute("data-status");

afterEach(cleanup);

describe("useIdentityAccountGate", () => {
  it("checking → ready when whoAmI answers; provisionMyAccount is never called", async () => {
    const whoAmI = vi.fn(async () => EXISTING);
    const provisionMyAccount = vi.fn();
    withClient({ identityAccount: { whoAmI, provisionMyAccount } });

    expect(status()).toBe("checking");
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_existing");
    expect(whoAmI).toHaveBeenCalledTimes(1);
    expect(provisionMyAccount).not.toHaveBeenCalled();
  });

  it("checking → provisioning → ready on NOT_FOUND (the first sign-in)", async () => {
    const provision = deferred<IdentityAccount>();
    const whoAmI = vi.fn(async () => {
      throw notFound();
    });
    const provisionMyAccount = vi.fn(() => provision.promise);
    withClient({ identityAccount: { whoAmI, provisionMyAccount } });

    await waitFor(() => expect(status()).toBe("provisioning"));
    expect(provisionMyAccount).toHaveBeenCalledTimes(1);

    provision.resolve(CREATED);
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_created");
  });

  it("any other whoAmI error is the error state with its message; no provisioning", async () => {
    const whoAmI = vi.fn(async () => {
      throw new StigmerError(
        "unauthenticated",
        "token expired",
        Code.Unauthenticated,
      );
    });
    const provisionMyAccount = vi.fn();
    withClient({ identityAccount: { whoAmI, provisionMyAccount } });

    await waitFor(() => expect(status()).toBe("error"));
    expect(probe().getAttribute("data-message")).toBe("token expired");
    expect(provisionMyAccount).not.toHaveBeenCalled();
  });

  it("the error state keeps the caught error beside its message, so a view can say it from its kind", async () => {
    const whoAmI = vi.fn(async () => {
      throw new StigmerError("unauthenticated", "token expired", Code.Unauthenticated);
    });
    withClient({ identityAccount: { whoAmI, provisionMyAccount: vi.fn() } });

    await waitFor(() => expect(status()).toBe("error"));
    expect(probe().getAttribute("data-error-category")).toBe("unauthenticated");
    expect(probe().getAttribute("data-message")).toBe("token expired");
  });

  it("a thrown non-error still reaches the error state as an Error", async () => {
    const whoAmI = vi.fn(async () => {
      throw "connection reset";
    });
    withClient({ identityAccount: { whoAmI, provisionMyAccount: vi.fn() } });

    await waitFor(() => expect(status()).toBe("error"));
    expect(probe().getAttribute("data-error-name")).toBe("Error");
    expect(probe().getAttribute("data-message")).toBe("connection reset");
  });

  it("a provisioning failure is the error state with the provisioner's message", async () => {
    const whoAmI = vi.fn(async () => {
      throw notFound();
    });
    const provisionMyAccount = vi.fn(async () => {
      throw new StigmerError(
        "unavailable",
        "userinfo answered 503",
        Code.Unavailable,
      );
    });
    withClient({ identityAccount: { whoAmI, provisionMyAccount } });

    await waitFor(() => expect(status()).toBe("error"));
    expect(probe().getAttribute("data-message")).toBe("userinfo answered 503");
  });

  it("retry() from error restarts at checking and can reach ready", async () => {
    let calls = 0;
    const whoAmI = vi.fn(async () => {
      calls += 1;
      if (calls === 1)
        throw new StigmerError("unavailable", "warming up", Code.Unavailable);
      return EXISTING;
    });
    withClient({ identityAccount: { whoAmI } });

    await waitFor(() => expect(status()).toBe("error"));
    fireEvent.click(probe());
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_existing");
    expect(whoAmI).toHaveBeenCalledTimes(2);
  });

  it("a retry while whoAmI is in flight discards the earlier attempt's answer", async () => {
    const first = deferred<IdentityAccount>();
    const second = deferred<IdentityAccount>();
    const answers = [first.promise, second.promise];
    const whoAmI = vi.fn(() => answers.shift()!);
    withClient({ identityAccount: { whoAmI } });

    await waitFor(() => expect(whoAmI).toHaveBeenCalledTimes(1));
    fireEvent.click(probe());
    await waitFor(() => expect(whoAmI).toHaveBeenCalledTimes(2));

    // `act` flushes React's work, so a stale setState would be visible here.
    await act(async () => {
      first.resolve(EXISTING);
    });
    expect(status(), "the stale attempt must not settle the gate").toBe(
      "checking",
    );

    second.resolve(CREATED);
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_created");
  });

  it("a retry while provisioning is in flight discards the earlier attempt's outcome", async () => {
    const provision = deferred<IdentityAccount>();
    let whoAmICalls = 0;
    const whoAmI = vi.fn(async () => {
      whoAmICalls += 1;
      if (whoAmICalls === 1) throw notFound();
      return EXISTING;
    });
    const provisionMyAccount = vi.fn(() => provision.promise);
    withClient({ identityAccount: { whoAmI, provisionMyAccount } });

    await waitFor(() => expect(status()).toBe("provisioning"));
    fireEvent.click(probe());
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_existing");

    // The abandoned provisioning settles late; the gate keeps the second
    // attempt's answer.
    await act(async () => {
      provision.reject(
        new StigmerError("unavailable", "late failure", Code.Unavailable),
      );
    });
    expect(status()).toBe("ready");
    expect(probe().getAttribute("data-account")).toBe("ida_existing");
  });

  it("startSeparateAccount() after the refusal makes the account and reaches ready, without asking again", async () => {
    const separate = deferred<IdentityAccount>();
    const whoAmI = vi.fn(async () => {
      throw notFound();
    });
    const provisionMyAccount = vi.fn(async () => {
      throw new StigmerError("failed-precondition", "This email already has a Stigmer account", Code.FailedPrecondition);
    });
    const provisionMySeparateAccount = vi.fn(() => separate.promise);
    withClient({ identityAccount: { whoAmI, provisionMyAccount, provisionMySeparateAccount } });

    await waitFor(() => expect(status()).toBe("error"));
    expect(provisionMySeparateAccount, "never on its own").not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("separate"));
    expect(status()).toBe("provisioning");
    separate.resolve(CREATED);
    await waitFor(() => expect(status()).toBe("ready"));
    expect(probe().getAttribute("data-account")).toBe("ida_created");
    expect(provisionMyAccount).toHaveBeenCalledTimes(1);
  });

  it("a separate account that fails is the error state, and retry() starts over", async () => {
    let known = false;
    const whoAmI = vi.fn(async () => {
      if (!known) throw notFound();
      return EXISTING;
    });
    const unavailable = async () => {
      throw new StigmerError("unavailable", "try later", Code.Unavailable);
    };
    withClient({ identityAccount: { whoAmI, provisionMyAccount: unavailable, provisionMySeparateAccount: unavailable } });

    await waitFor(() => expect(status()).toBe("error"));
    fireEvent.click(screen.getByTestId("separate"));
    await waitFor(() => expect(probe().getAttribute("data-message")).toBe("try later"));
    known = true;
    fireEvent.click(probe());
    await waitFor(() => expect(status()).toBe("ready"));
  });

  it("isEnabled: false bypasses the gate — ready at once, no RPC", async () => {
    const whoAmI = vi.fn(async () => EXISTING);
    withClient({ identityAccount: { whoAmI } }, false);

    expect(status()).toBe("ready");
    fireEvent.click(screen.getByTestId("separate"));
    await act(async () => {});
    expect(status()).toBe("ready");
    expect(whoAmI).not.toHaveBeenCalled();
  });
});
