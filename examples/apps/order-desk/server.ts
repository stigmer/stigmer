/**
 * The order desk's tool server on Node: the handler in shop/lib/tools.ts, mounted on
 * node:http. `/mcp` serves `look_up_order` and `refund_policy`, and
 * `/host/token` is the shop's stand-in sign-in that hands a customer a
 * short-lived token (shop/lib/tools.ts says who sees what).
 *
 * A Stigmer agent calls the tools from wherever its turn runs, so the
 * server must be reachable from the internet (on your laptop, through a
 * tunnel), and a tunnel puts it on the open internet: every call must carry
 * a customer's token or, when ORDER_DESK_TOKEN is set, the shop's key
 * (`Authorization: Bearer <ORDER_DESK_TOKEN>`), or it is refused.
 *
 *   ORDER_DESK_TOKEN=<a long random string> npm start      # listens on PORT, 8787 by default
 *   npm start                                              # customers' tokens only
 *
 * ORDER_DESK_SIGNING_KEY (64 hex characters) keeps customers' tokens valid
 * across restarts and across copies; unset, the server makes one at start.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { orderDeskTools } from "./shop/lib/tools.js";

export interface OrderDeskServerOptions {
  /** The shop's key; unset, only customers' tokens are served. */
  readonly key?: string;
  /** Signs customers' tokens; a fresh random key when unset. */
  readonly signingKey?: Uint8Array;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

/** The HTTP server, not yet listening. */
export function orderDeskServer(options: OrderDeskServerOptions = {}): Server {
  const handle = orderDeskTools({
    signingKey: options.signingKey ?? randomBytes(32),
    ...(options.key !== undefined && { key: options.key }),
    log: options.log ?? console.log,
    ...(options.now !== undefined && { now: options.now }),
  });
  return createServer((req, res) => {
    void toRequest(req)
      .then(handle)
      .then((response) => send(response, res))
      .catch((error: unknown) => {
        console.error(error);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
  });
}

/** A node:http request as a fetch `Request`, its body read whole. */
async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = chunks.length === 0 || req.method === "GET" || req.method === "HEAD" ? null : Buffer.concat(chunks);
  return new Request(new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`), { method: req.method ?? "GET", headers, body });
}

/** A fetch `Response` written to a node:http response, its body streamed. */
async function send(response: Response, res: ServerResponse): Promise<void> {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) {
    res.end();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream).pipe(res).on("finish", resolve).on("error", reject);
  });
}

/** The signing key ORDER_DESK_SIGNING_KEY names, or undefined to make one. */
function signingKeyFromEnv(): Uint8Array | undefined {
  const hex = process.env.ORDER_DESK_SIGNING_KEY ?? "";
  if (hex === "") return undefined;
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    console.error("ORDER_DESK_SIGNING_KEY must be 64 hex characters, for example: export ORDER_DESK_SIGNING_KEY=$(openssl rand -hex 32)");
    process.exit(1);
  }
  return Buffer.from(hex, "hex");
}

function main(): void {
  const key = process.env.ORDER_DESK_TOKEN ?? "";
  if (key !== "" && key.length < 16) {
    console.error("ORDER_DESK_TOKEN must be a long random string, for example: export ORDER_DESK_TOKEN=$(openssl rand -hex 24)");
    process.exit(1);
  }
  const signingKey = signingKeyFromEnv();
  const port = Number(process.env.PORT ?? 8787);
  orderDeskServer({ ...(key !== "" && { key }), ...(signingKey !== undefined && { signingKey }) }).listen(port, () => {
    console.log(`Order desk tools at http://localhost:${port}/mcp; customers' tokens at http://localhost:${port}/host/token.`);
    console.log(key === "" ? "Only customers' tokens are served (ORDER_DESK_TOKEN is unset)." : "Calls without the key or a customer's token are refused.");
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
