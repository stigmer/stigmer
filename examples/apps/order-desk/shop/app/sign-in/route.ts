/**
 * The stand-in sign-in: the form on the home page posts an email here, and
 * `/sign-in?user=<email>` does the same from an address bar or a script. The
 * customer is kept in a cookie (lib/session.ts) and sent to their orders.
 */
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isEmail } from "@/lib/session";

function signIn(request: NextRequest, email: string): NextResponse {
  const response = NextResponse.redirect(new URL(isEmail(email) ? "/" : "/?error=email", request.url), 303);
  if (isEmail(email)) response.cookies.set(SESSION_COOKIE, email, { httpOnly: true, sameSite: "lax", path: "/" });
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData();
  return signIn(request, String(form.get("email") ?? "").trim());
}

export function GET(request: NextRequest): NextResponse {
  return signIn(request, (request.nextUrl.searchParams.get("user") ?? "").trim());
}
