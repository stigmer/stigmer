/**
 * The shop's own copy of its tool server: the one handler (tools.ts), with
 * the shop's settings, which app/mcp/route.ts and app/host/token/route.ts
 * both hand their requests to. Next bundles each route on its own, so the
 * handler and its signing key live on `globalThis`: a token one route gives
 * is one the other accepts.
 */
import { orderDeskTools } from "./tools.js";

type Handler = (request: Request) => Promise<Response>;

const holder = globalThis as typeof globalThis & { orderDeskToolServer?: Handler };

/** ORDER_DESK_SIGNING_KEY's 32 bytes, or fresh random ones when it is unset. */
function signingKey(): Uint8Array {
  const hex = process.env.ORDER_DESK_SIGNING_KEY ?? "";
  if (hex === "") return crypto.getRandomValues(new Uint8Array(32));
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("ORDER_DESK_SIGNING_KEY must be 64 hex characters (openssl rand -hex 32)");
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

/** The shop's tool server, made once per process. */
export function toolServer(): Handler {
  holder.orderDeskToolServer ??= orderDeskTools({
    signingKey: signingKey(),
    ...(process.env.ORDER_DESK_TOKEN ? { key: process.env.ORDER_DESK_TOKEN } : {}),
    log: (line) => console.log(`[order desk tools] ${line}`),
  });
  return holder.orderDeskToolServer;
}
