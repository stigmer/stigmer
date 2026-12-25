// ---------------------------------------------------------------------------
// The server the app points at: connecting, why one cannot be used, and
// choosing another
//
// The real ServerProvider and screens over Tauri's IPC mock, the host
// answering `current_server` and `choose_server` as src-tauri/src/server.rs
// does; the SDK client's getServerInfo is the test's. Pinned: the app asks
// the host which server (the build's default when none was chosen) and
// connects to it; each way a server cannot be used says what happened and
// offers another server; an address the host refuses shows its reason; an
// accepted one is connected to.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri, type TauriMock } from "../../__test-utils__/tauri";

type Answer = () => Promise<Record<string, unknown>>;
const sdk = vi.hoisted(() => ({
  answers: new Map<string, () => Promise<Record<string, unknown>>>(),
  asked: [] as string[],
  configs: [] as { getAccessToken?: () => unknown; apiKey?: string }[],
}));
vi.mock("@stigmer/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stigmer/client")>();
  return {
    // The kit's failure note reads the error's kind with the client's own helpers.
    ...actual,
    Stigmer: class {
    platform: { getServerInfo: () => Promise<Record<string, unknown>> };
    constructor(config: ConstructorParameters<typeof actual.Stigmer>[0]) {
      // The real client is built first, so a config the SDK refuses fails
      // here as it fails in the app.
      new actual.Stigmer(config);
      sdk.configs.push(config);
      this.platform = {
        getServerInfo: () => {
          sdk.asked.push(config.baseUrl);
          const answer = sdk.answers.get(config.baseUrl);
          return answer ? answer() : new Promise(() => {});
        },
      };
    }
    },
  };
});

import { ServerProvider, useServer } from "../ServerProvider";
import { ConnectScreen, DESKTOP_SIGN_IN_GUIDE } from "../ConnectScreen";

const ACME = "https://stigmer.acme.internal";
const CLOUD = "https://api.stigmer.ai";

function answers(origin: string, answer: Answer) {
  sdk.answers.set(origin, answer);
}

/** A network failure, as the client reports one: its cause is the transport's own error. */
function unreachable(): Promise<never> {
  const transport = new TypeError("error sending request: Connection refused");
  const connect = Object.assign(new Error("Connection refused"), { name: "ConnectError", cause: transport });
  return Promise.reject(Object.assign(new Error("Connection refused"), { code: "unknown", cause: connect }));
}

function notStigmer(): Promise<never> {
  const connect = Object.assign(new Error("HTTP 404"), { name: "ConnectError" });
  return Promise.reject(Object.assign(new Error("HTTP 404"), { code: "unimplemented", cause: connect }));
}

/** Shows what the provider decided, beside the screen, when it is connected. */
function Outcome() {
  const { connection, origin } = useServer();
  return connection.phase === "connected" ? (
    <p data-testid="outcome">
      {origin} {connection.outcome.kind}
    </p>
  ) : null;
}

function renderScreen(): void {
  render(
    <ServerProvider>
      <ConnectScreen />
      <Outcome />
      <ChooseProbe />
    </ServerProvider>,
  );
}

function host(chosen: string | null = null, extra: Parameters<typeof mockTauri>[0] = {}): TauriMock {
  return mockTauri({
    current_server: (args) => chosen ?? String(args.buildDefault).replace(/\/$/, ""),
    open_auth_in_browser: () => null,
    ...extra,
  });
}

function ChoosingProbe() {
  const { label, isChoosing, setChoosing, choose } = useServer();
  return (
    <div>
      <p data-testid="choosing">
        {label} {String(isChoosing)}
      </p>
      <button onClick={() => setChoosing(true)}>open the form</button>
      <button onClick={() => void choose("api.stigmer.ai")}>choose the cloud</button>
    </div>
  );
}

/** Chooses a server through the form, from whatever screen shows. */
let chooseFromScreen: (url: string) => Promise<void> = async () => {};

function ChooseProbe() {
  const { choose } = useServer();
  chooseFromScreen = async (url) => {
    await act(async () => {
      await choose(url);
    });
  };
  return null;
}

beforeEach(() => {
  sdk.answers.clear();
  sdk.asked = [];
  sdk.configs = [];
  vi.unstubAllEnvs();
  vi.stubEnv("VITE_STIGMER_API_URL", CLOUD);
});

describe("DSK-07 connecting to the chosen server", () => {
  it("asks the host which server, offering the build's default, and connects to the one it names", async () => {
    const tauri = host(ACME);
    answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    renderScreen();

    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`));
    expect(tauri.callsTo("current_server")).toEqual([{ buildDefault: CLOUD }]);
    expect(sdk.asked).toEqual([ACME]);
  });

  it("asks before anyone signs in, with no credential", async () => {
    host(ACME);
    answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    renderScreen();

    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`));
    expect(sdk.configs).toHaveLength(1);
    expect(sdk.configs[0].apiKey).toBeUndefined();
    expect(await sdk.configs[0].getAccessToken?.()).toBeNull();
  });

  it("says it is connecting while the server has not answered", async () => {
    host(ACME);
    renderScreen();

    expect(await screen.findByText("Connecting to stigmer.acme.internal…")).toBeTruthy();
  });

  it("says when nothing answered at the address, and tries again on request", async () => {
    host(ACME);
    answers(ACME, unreachable);
    renderScreen();

    expect((await screen.findByRole("alert")).textContent).toContain("Stigmer Desktop can't reach stigmer.acme.internal.");
    answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`));
    expect(sdk.asked).toEqual([ACME, ACME]);
  });

  it("stops waiting when the server never answers, and says it can't reach it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      host(ACME);
      renderScreen();

      expect(await screen.findByText("Connecting to stigmer.acme.internal…")).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(16_000));

      expect(screen.getByRole("alert").textContent).toContain("Stigmer Desktop can't reach stigmer.acme.internal.");
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(sdk.asked).toEqual([ACME]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a server that answered in time, when the clock passes the limit afterwards", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      host(ACME);
      answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
      renderScreen();

      await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`));
      await act(() => vi.advanceTimersByTimeAsync(16_000));

      expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the server the person moved to, when the one they left passes its limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      host(ACME, { choose_server: () => CLOUD });
      answers(CLOUD, async () => ({ authenticationRequired: false, deploymentMode: "cloud" }));
      renderScreen();

      expect(await screen.findByText("Connecting to stigmer.acme.internal…")).toBeTruthy();
      await chooseFromScreen("cloud");
      await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${CLOUD} open`));

      await act(() => vi.advanceTimersByTimeAsync(16_000));

      expect(screen.getByTestId("outcome").textContent).toBe(`${CLOUD} open`);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores an answer that arrives after the app gave up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let answerAcme: (info: Record<string, unknown>) => void = () => {};
      host(ACME);
      answers(ACME, () => new Promise((resolve) => (answerAcme = resolve)));
      renderScreen();

      expect(await screen.findByText("Connecting to stigmer.acme.internal…")).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(16_000));
      expect(screen.getByRole("alert").textContent).toContain("Stigmer Desktop can't reach stigmer.acme.internal.");

      await act(async () => {
        answerAcme({ authenticationRequired: false, deploymentMode: "local" });
        await Promise.resolve();
      });

      expect(screen.getByRole("alert").textContent).toContain("Stigmer Desktop can't reach stigmer.acme.internal.");
      expect(screen.queryByTestId("outcome")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when what answered is not a Stigmer server, with nothing to try again", async () => {
    host(ACME);
    answers(ACME, notStigmer);
    renderScreen();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "stigmer.acme.internal doesn't look like a Stigmer server.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Use another server" })).toBeTruthy();
  });

  it("says a server that signs people in but offers the app no sign-in is not set up, and how an operator sets it up", async () => {
    const tauri = host(CLOUD);
    answers(CLOUD, async () => ({ authenticationRequired: true, deploymentMode: "cloud" }));
    renderScreen();

    expect(await screen.findByText("Stigmer Cloud isn't set up for Stigmer Desktop yet.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "How an operator sets it up" }));
    expect(tauri.callsTo("open_auth_in_browser")).toEqual([{ authUrl: DESKTOP_SIGN_IN_GUIDE }]);
  });
});

describe("DSK-07 an answer for a server the person left", () => {
  it("is ignored, whether it arrives as an answer or a failure", async () => {
    let answerAcme: (info: Record<string, unknown>) => void = () => {};
    let failOther: (error: unknown) => void = () => {};
    host(ACME, {
      choose_server: (args) => (String(args.url) === "other" ? "https://other.acme.internal" : CLOUD),
    });
    answers(ACME, () => new Promise((resolve) => (answerAcme = resolve)));
    answers("https://other.acme.internal", () => new Promise((_resolve, reject) => (failOther = reject)));
    answers(CLOUD, async () => ({ authenticationRequired: false, deploymentMode: "cloud" }));
    renderScreen();

    await waitFor(() => expect(sdk.asked).toEqual([ACME]));
    expect(screen.getByText("Connecting to stigmer.acme.internal…")).toBeTruthy();
    await chooseFromScreen("other");
    await waitFor(() => expect(sdk.asked).toEqual([ACME, "https://other.acme.internal"]));
    await chooseFromScreen("cloud");
    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${CLOUD} open`));

    answerAcme({ authenticationRequired: true, deploymentMode: "local" });
    failOther(new Error("too late"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId("outcome").textContent).toBe(`${CLOUD} open`);
  });
});

describe("useServer", () => {
  it("refuses to be read outside the server provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Reader() {
      useServer();
      return null;
    }
    expect(() => render(<Reader />)).toThrowError("useServer must be used within ServerProvider");
  });
});

describe("DSK-07 choosing another server", () => {
  it("shows the host's reason for an address it refuses, and connects to one it accepts", async () => {
    const tauri = host(ACME, {
      choose_server: (args) => {
        if (String(args.url).startsWith("http://")) {
          throw "http://intranet uses http, which would send your sign-in in clear across the network.";
        }
        return "https://other.acme.internal";
      },
    });
    answers(ACME, unreachable);
    answers("https://other.acme.internal", async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    renderScreen();

    await userEvent.click(await screen.findByRole("button", { name: "Use another server" }));
    const address = screen.getByLabelText("Server address");
    await userEvent.type(address, "http://intranet");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toContain("would send your sign-in in clear");
    expect(address.getAttribute("aria-invalid")).toBe("true");

    await userEvent.clear(address);
    await userEvent.type(address, "other.acme.internal");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe("https://other.acme.internal open"));
    expect(tauri.callsTo("choose_server").map((call) => call.url)).toEqual(["http://intranet", "other.acme.internal"]);
  });

  it("closes the form once a server is chosen, and names the server as it named itself", async () => {
    host(ACME, { choose_server: () => CLOUD });
    answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    answers(CLOUD, async () => ({ authenticationRequired: false, deploymentMode: "cloud" }));
    render(
      <ServerProvider>
        <ChoosingProbe />
      </ServerProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("choosing").textContent).toBe("stigmer.acme.internal false"));

    await userEvent.click(screen.getByRole("button", { name: "open the form" }));
    expect(screen.getByTestId("choosing").textContent).toBe("stigmer.acme.internal true");
    await userEvent.click(screen.getByRole("button", { name: "choose the cloud" }));

    await waitFor(() => expect(screen.getByTestId("choosing").textContent).toBe("Stigmer Cloud false"));
  });

  it("leaves the old server's place when another server is chosen, and keeps it when the same one is chosen again", async () => {
    host(ACME, { choose_server: (args) => String(args.url) });
    answers(ACME, async () => ({ authenticationRequired: false, deploymentMode: "local" }));
    answers(CLOUD, async () => ({ authenticationRequired: false, deploymentMode: "cloud" }));
    const leftServer = vi.fn();
    render(
      <ServerProvider onServerChanged={leftServer}>
        <Outcome />
        <ChooseProbe />
      </ServerProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("outcome").textContent).toBe(`${ACME} open`));

    await chooseFromScreen(ACME);
    expect(leftServer).not.toHaveBeenCalled();
    await chooseFromScreen(CLOUD);
    expect(leftServer).toHaveBeenCalledTimes(1);
  });

  it("goes back from the form to where the person was", async () => {
    host(ACME);
    answers(ACME, notStigmer);
    renderScreen();

    await userEvent.click(await screen.findByRole("button", { name: "Use another server" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.getByRole("alert").textContent).toContain("stigmer.acme.internal doesn't look like a Stigmer server.");
  });

  it("asks for another server, with no way back, when the build's own address is not usable", async () => {
    host(null, {
      current_server: () => {
        throw "This build's server address is not usable: ftp://x uses ftp:, not a web address.";
      },
    });
    renderScreen();

    expect((await screen.findByRole("alert")).textContent).toContain("This build's server address is not usable");
    expect(screen.getByLabelText("Server address")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });
});
