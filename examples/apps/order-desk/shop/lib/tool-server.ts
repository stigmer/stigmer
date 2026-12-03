/**
 * The shop's own copy of its tool server: the one handler (tools.ts), with
 * the shop's settings, which app/mcp/route.ts and app/host/token/route.ts
 * both hand their requests to. Next bundles each route on its own, so the
 * handler and its signing key live on `globalThis`: a token one route gives
 * is one the other accepts.
 *
 * Unset, ORDER_DESK_SIGNING_KEY falls back to the sample's own fixed key, the
 * same in every copy of the shop, so a token survives a restart and a second
 * `next dev` on this computer. That gives nothing away: `/host/token` hands
 * anyone a token for any customer already. Stigmer's public copy signs with a
 * secret key of its own, so its tokens and these never mix.
 */
import { orderDeskTools } from "./tools.js";

type Handler = (request: Request) => Promise<Response>;

const holder = globalThis as typeof globalThis & { orderDeskToolServer?: Handler };

/** The sample's own signing key: 32 bytes anyone can read here, used when ORDER_DESK_SIGNING_KEY is unset. */
const SAMPLE_SIGNING_KEY = "6f726465722d6465736b2073616d706c65206b65793a206e6f74206120736563";

/** ORDER_DESK_SIGNING_KEY's 32 bytes, or the sample's own when it is unset. */
function signingKey(): Uint8Array {
  const hex = process.env.ORDER_DESK_SIGNING_KEY || SAMPLE_SIGNING_KEY;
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
