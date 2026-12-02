/**
 * `/mcp`: the shop's tools, `look_up_order` and `refund_policy`, over MCP
 * (Streamable HTTP), to a caller with a customer's token or the shop's key
 * (lib/tools.ts says who sees what).
 */
import { toolServer } from "@/lib/tool-server";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return toolServer()(request);
}

export function GET(request: Request): Promise<Response> {
  return toolServer()(request);
}

export function DELETE(request: Request): Promise<Response> {
  return toolServer()(request);
}
