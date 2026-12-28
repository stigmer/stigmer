// ---------------------------------------------------------------------------
// A Stigmer API behind a stubbed `fetch`
//
// For a test that keeps the real SDK client and its transport, and says only
// what the server answers: each RPC by its method name, everything else
// refused as unimplemented. The calls are listed with the credential each one
// carried, since that is what such a test is usually about.
// ---------------------------------------------------------------------------

import {
  toBinary,
  type DescMessage,
  type MessageShape,
} from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";

const HEADERS = { "content-type": "application/grpc-web+proto" };

/** One call the API was asked, in order. */
export interface ApiCall {
  /** The method's name, such as `listMine`. */
  readonly rpc: string;
  /** The `Authorization` header, or null when the call carried none. */
  readonly authorization: string | null;
}

/** An API that answers each RPC in `answers`; hand its `fetch` to `vi.stubGlobal`. */
export function fakeApi(answers: Readonly<Record<string, () => Response>>) {
  const calls: ApiCall[] = [];
  const fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const rpc = requestUrl(input).split("/").at(-1) ?? "";
    calls.push({
      rpc,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return answers[rpc]?.() ?? refusal(Code.Unimplemented);
  };
  return { calls, fetch };
}

/** The address a `fetch` was called with. */
export function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

/** A gRPC-Web answer to a unary call: the message's frame, then the trailers'. */
export function answer<Desc extends DescMessage>(
  schema: Desc,
  message: MessageShape<Desc>,
): Response {
  return new Response(
    new Uint8Array([
      ...frame(0x00, toBinary(schema, message)),
      ...frame(0x80, new TextEncoder().encode("grpc-status: 0\r\n")),
    ]),
    { headers: HEADERS },
  );
}

/** A gRPC-Web refusal: no message, the status in the headers. */
export function refusal(code: Code): Response {
  return new Response(null, {
    headers: { ...HEADERS, "grpc-status": String(code) },
  });
}

/** A frame: one flag byte, the length as four bytes, the content. */
function frame(flag: number, content: Uint8Array): Uint8Array {
  const framed = new Uint8Array(5 + content.length);
  framed[0] = flag;
  new DataView(framed.buffer).setUint32(1, content.length);
  framed.set(content, 5);
  return framed;
}
