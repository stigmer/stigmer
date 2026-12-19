/**
 * `POST /host/token` with `{ "user": "<email>" }` answers `{ token }`: a
 * customer's short-lived token for the shop's tools, from the stand-in
 * sign-in, in a field named `token` and nothing else. It hands anyone a
 * token for any customer, which is only safe because the orders are made
 * up; your own app gives one only to the person its sign-in proved.
 */
import { toolServer } from "@/lib/tool-server";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return toolServer()(request);
}
