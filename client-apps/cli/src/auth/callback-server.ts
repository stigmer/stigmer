// A short-lived loopback HTTP server that receives the identity provider's
// redirect carrying the authorization code. Lifecycle: new -> start ->
// waitForCallback -> answer -> shutdown.
//
// The browser's request for the callback is held open until the caller
// answers it, because only the caller knows how the sign-in ended: the state
// check and the token exchange run after the code arrives, and a page sent
// before them could claim a success that then failed. The caller answers with
// the page that tells the truth (signed in, as whom; or what went wrong), and
// `shutdown` answers any request still held with the error page, so a throw
// never leaves the tab waiting. The cost is the exchange's half second of
// the browser's own spinner. A callback that already says it failed (the
// provider's `error`, or no code) is answered at once.
//
// A tab can leave while the sign-in finishes (closed, or reloaded). A held
// request whose browser has gone takes no page and is never waited on, and a
// reload of the same callback is held beside it, or gets the page already
// answered, so it never reads "isn't waiting" for a sign-in that is about to
// succeed.
//
// It binds 127.0.0.1 on the first free port of the list it is given: the
// loopback callbacks an operator registers for the native client
// (`http://127.0.0.1:17234-17236/auth/callback`, the same three the desktop
// app's debug build returns to), so a second sign-in running elsewhere on the
// machine takes the next port instead of failing.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { finished } from "node:stream";
import { CliExitError, ExitCode } from "../errors/index.js";
import { HOLDING_PAGE, renderErrorPage } from "./pages.js";

export interface CallbackResult {
  readonly code: string;
  readonly state: string;
  /** Send the browser its page; the first call wins, later ones are ignored. */
  answer(html: string): void;
}

type Settler = {
  resolve(result: CallbackResult): void;
  reject(error: Error): void;
};

export class CallbackServer {
  private server?: Server;
  private settler?: Settler;
  private boundPort?: number;
  /** The browser's requests for the one callback the sign-in waits on: the first, and any reload of it. */
  private held: ServerResponse[] = [];
  /** The code the held request carried, so a reload of it is recognised. */
  private heldCode?: string;
  /** The page the sign-in answered, for a reload that comes after it. */
  private answered?: string;
  private sent?: Promise<void>;

  constructor(
    private readonly ports: readonly number[],
    private readonly path: string,
  ) {}

  /** The port bound by {@link start}. */
  get port(): number {
    if (this.boundPort === undefined) throw new Error("callback server not started");
    return this.boundPort;
  }

  /** The redirect address the provider calls back on. */
  get redirectUri(): string {
    return `http://127.0.0.1:${this.port}${this.path}`;
  }

  /** Bind 127.0.0.1 on the first free port, reporting a clear error when none is. */
  async start(): Promise<void> {
    const failures: string[] = [];
    for (const port of this.ports) {
      try {
        this.server = await listen(port, (req, res) => this.handle(req, res));
        this.boundPort = port;
        return;
      } catch (err) {
        failures.push(`${port}: ${(err as Error).message}`);
      }
    }
    throw new CliExitError(
      `failed to start the sign-in callback on 127.0.0.1 (ports ${this.ports.join(", ")} are in use)`,
      ExitCode.General,
      ["Finish or stop the other sign-in, then try again.", ...failures.map((f) => `  ${f}`)],
    );
  }

  /** Resolve when the OAuth callback arrives; reject on error or timeout. */
  waitForCallback(timeoutMs: number): Promise<CallbackResult> {
    return new Promise<CallbackResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settler = undefined;
        reject(
          new CliExitError("the sign-in wasn't finished in the browser in time, so nothing was saved", ExitCode.General, [
            "Run 'stigmer auth login' again and finish signing in on the page it opens.",
            "Where no browser can open here, run 'stigmer auth login --device' instead.",
          ]),
        );
      }, timeoutMs);
      const settle = (): void => {
        clearTimeout(timer);
        this.settler = undefined;
      };
      this.settler = {
        resolve: (result) => {
          settle();
          resolve(result);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      };
    });
  }

  /** Answer a request still held, then stop listening. */
  async shutdown(): Promise<void> {
    this.answerHeld(renderErrorPage("The terminal stopped before the sign-in finished."));
    // The page must reach the browser before the connections are cut.
    await this.sent;
    const server = this.server;
    if (server === undefined) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${this.boundPort ?? 0}`);
    res.setHeader("Content-Type", "text/html; charset=utf-8");

    if (url.pathname !== this.path) {
      res.end(HOLDING_PAGE);
      return;
    }

    const errorCode = url.searchParams.get("error");
    if (errorCode !== null) {
      const description = url.searchParams.get("error_description") ?? "";
      const message =
        errorCode === "access_denied" ? "You cancelled the sign-in." : "The sign-in was cancelled or refused.";
      res.end(renderErrorPage(message, `${errorCode}${description ? `: ${description}` : ""}`));
      this.settler?.reject(
        new CliExitError(`authentication failed: ${errorCode}${description ? ` — ${description}` : ""}`, ExitCode.Auth),
      );
      return;
    }

    const code = url.searchParams.get("code");
    if (code === null || code === "") {
      res.end(renderErrorPage("The sign-in page came back without a code."));
      this.settler?.reject(new CliExitError("callback did not contain an authorization code", ExitCode.Auth));
      return;
    }

    if (code === this.heldCode) {
      // A reload of the held callback: it gets the page the sign-in answered,
      // or waits for it beside the first request.
      if (this.answered !== undefined) res.end(this.answered);
      else this.held.push(res);
      return;
    }

    if (this.settler === undefined || this.heldCode !== undefined) {
      // Nobody is waiting for a code (a second callback, or one after the
      // wait ended): nothing will finish this sign-in from here.
      res.end(renderErrorPage("This sign-in isn't waiting in your terminal."));
      return;
    }
    this.held = [res];
    this.heldCode = code;
    this.settler.resolve({
      code,
      state: url.searchParams.get("state") ?? "",
      answer: (html) => this.answerHeld(html),
    });
  }

  private answerHeld(html: string): void {
    if (this.answered !== undefined) return;
    this.answered = html;
    // A browser that has gone takes no page: nothing would flush, so nothing is awaited.
    const live = this.held.filter((res) => !res.writableEnded && !res.destroyed);
    this.held = [];
    this.sent = Promise.all(
      live.map(
        (res) =>
          new Promise<void>((resolve) => {
            // `finished` settles on a stream that closes before it flushes, too.
            finished(res, () => resolve());
            res.end(html);
          }),
      ),
    ).then(() => undefined);
  }
}

function listen(port: number, handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}
