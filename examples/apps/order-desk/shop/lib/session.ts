/**
 * Who is signed in to the shop: a stand-in sign-in that keeps the customer's
 * email in a cookie (app/sign-in/route.ts sets it). It proves nothing: anyone
 * can sign in as anyone, which is only safe because every order is made up.
 * Your own app reads its real session here instead.
 */
import { cookies } from "next/headers";

/** The cookie the stand-in sign-in keeps the customer's email in. */
export const SESSION_COOKIE = "order_desk_customer";

/** A signed-in customer. */
export interface Session {
  /** The email they signed in with: whose orders they see. */
  readonly email: string;
}

/** The signed-in customer, or null. */
export async function getSession(): Promise<Session | null> {
  const email = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  return isEmail(email) ? { email } : null;
}

/** Whether `value` reads as an email address. */
export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+$/.test(value);
}
