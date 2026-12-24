// The app a developer already had: a Next.js product with Tailwind 3, its own
// sign-in and its own top bar, as pure files, so the Where it runs → In your app handover is
// proven where it is hardest and not only on a new app's empty page.
//
// What makes it that developer's app rather than a stock one:
// - Tailwind 3 through PostCSS, whose `@tailwind` directives process every
//   stylesheet the app imports, the kit's included (stigmer/stigmer#4010),
//   and whose utilities draw the app's own layout;
// - a sign-in of its own: a form, and a session cookie signed with a secret.
//   `getSession()` answers nobody when the signature is wrong, which is the
//   verified user the token route asks for;
// - a layout that fills the window and clips what does not fit
//   (`h-screen overflow-hidden` under a top bar), so a chat taller than the
//   space it is given can't be reached (stigmer/stigmer#3610).
//
// `wireChat` makes the two edits our setup guide tells a developer to make
// to the handed-over files, and nothing else. Each fails loudly when the text
// it edits is no longer what the handover writes.

import type { NextHost } from "./embed-tutorial";

/** The page of the app the chat goes on, inside the layout with the top bar. */
export const EXISTING_APP_PAGE = "/assistant";

/** The person whose conversation the journey follows. */
export const EXISTING_APP_PERSON = { id: "usr_17", email: "lee@orders.example", name: "Lee", password: "lee-signs-in" } as const;

/** The person who signs in after them, on the same browser tab. */
export const EXISTING_APP_NEXT_PERSON = { id: "usr_18", email: "noor@orders.example", name: "Noor", password: "noor-signs-in" } as const;

/** The session cookie the app sets. */
export const EXISTING_APP_COOKIE = "orders_session";

const PAGE_FILE = "app/(signed-in)/assistant/page.tsx";
/** What that page shows where the chat will go. */
const PAGE_BEFORE_THE_CHAT = '<p className="p-6 text-slate-600">Nothing here yet.</p>';
const PAGE = `export default function AssistantPage() {
  return ${PAGE_BEFORE_THE_CHAT};
}
`;
const ROUTE_FILE = "app/api/stigmer-token/route.ts";

/** The existing app, on the same Next.js, React and TypeScript as the stock app whose files are `stock`. */
function existingAppFiles(stock: Readonly<Record<string, string>>): Record<string, string> {
  const manifest = JSON.parse(stock["package.json"]!) as { name: string; devDependencies: Record<string, string> };
  manifest.name = "orders";
  Object.assign(manifest.devDependencies, { postcss: "^8", tailwindcss: "3.4.19" });
  return {
    ...stock,
    "package.json": `${JSON.stringify(manifest, null, 2)}\n`,
    ".env": "SESSION_SECRET=only-this-test-app-uses-it\n",
    "postcss.config.mjs": "export default { plugins: { tailwindcss: {} } };\n",
    "tailwind.config.ts": `import type { Config } from "tailwindcss";

export default { content: ["./app/**/*.tsx", "./components/**/*.tsx"] } satisfies Config;
`,
    "app/globals.css": "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n",
    "lib/session.ts": `import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
}

const COOKIE = ${JSON.stringify(EXISTING_APP_COOKIE)};

function signatureOf(value: string): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return Buffer.from(createHmac("sha256", secret).update(value).digest("base64url"));
}

export async function startSession(user: SignedInUser): Promise<void> {
  const value = Buffer.from(JSON.stringify(user)).toString("base64url");
  (await cookies()).set(COOKIE, \`\${value}.\${signatureOf(value)}\`, { httpOnly: true, sameSite: "lax", path: "/" });
}

/** Who is signed in, or null: only a cookie this app signed names anyone. */
export async function getSession(): Promise<SignedInUser | null> {
  const [value = "", signature = ""] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  const expected = signatureOf(value);
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as SignedInUser;
}
`,
    "lib/users.ts": `import type { SignedInUser } from "./session";

const PEOPLE = ${JSON.stringify([EXISTING_APP_PERSON, EXISTING_APP_NEXT_PERSON])};

export function userWithPassword(email: string, password: string): SignedInUser | null {
  const person = PEOPLE.find((each) => each.email === email && each.password === password);
  return person ? { id: person.id, email: person.email, name: person.name } : null;
}
`,
    "app/layout.tsx": `import "./globals.css";

export const metadata = { title: "Orders" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
`,
    "app/page.tsx": `import { redirect } from "next/navigation";

export default function Home() {
  redirect(${JSON.stringify(EXISTING_APP_PAGE)});
}
`,
    "app/login/page.tsx": `import { redirect } from "next/navigation";
import { startSession } from "@/lib/session";
import { userWithPassword } from "@/lib/users";

async function signIn(form: FormData) {
  "use server";
  const user = userWithPassword(String(form.get("email")), String(form.get("password")));
  if (!user) redirect("/login");
  await startSession(user);
  redirect(${JSON.stringify(EXISTING_APP_PAGE)});
}

export default function LoginPage() {
  return (
    <form action={signIn} className="mx-auto mt-24 flex w-80 flex-col gap-4 rounded-lg border bg-white p-6 shadow">
      <h1 className="text-lg font-semibold">Orders</h1>
      <label className="flex flex-col gap-1 text-sm">
        Email
        <input name="email" type="email" className="rounded border px-3 py-2" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Password
        <input name="password" type="password" className="rounded border px-3 py-2" />
      </label>
      <button className="rounded bg-indigo-600 px-3 py-2 text-white">Sign in</button>
    </form>
  );
}
`,
    "app/(signed-in)/layout.tsx": `import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const user = await getSession();
  if (!user) redirect("/login");
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex h-16 shrink-0 items-center justify-between border-b bg-white px-6">
        <span className="font-semibold">Orders</span>
        <span className="text-sm text-slate-600">{user.name}</span>
      </header>
      <main className="flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
`,
    [PAGE_FILE]: PAGE,
  };
}

/** The app as {@link runHandedOverNextApp} builds on it. */
export const EXISTING_APP: NextHost = { folder: "orders", files: existingAppFiles };

/** `text` with its one `from` replaced; throws when it is not there exactly once. */
function edited(text: string | undefined, from: string, to: string, file: string): string {
  if (text === undefined || text.split(from).length !== 2) throw new Error(`${file} no longer holds the text the setup guide has a developer replace:\n${from}\n\nin:\n${text}`);
  return text.replace(from, () => to);
}

/**
 * The handed-over files, fitted to the app as the setup guide says: the
 * route's `currentUser` reads the app's own session, and the chat goes on
 * the app's page, in the area its layout leaves. Every other file is as handed
 * over.
 */
export function wireChat(handedOver: Readonly<Record<string, string>>): Record<string, string> {
  const route = edited(
    handedOver[ROUTE_FILE],
    "  const devUser = process.env.STIGMER_DEV_USER;\n  return devUser ? { id: devUser, email: devUser } : null;\n",
    "  return getSession();\n",
    ROUTE_FILE,
  );
  return {
    ...handedOver,
    [ROUTE_FILE]: `import { getSession } from "@/lib/session";\n${route}`,
    [PAGE_FILE]: `import { StigmerAgentChat } from "@/components/StigmerAgentChat";\n\n${edited(PAGE, PAGE_BEFORE_THE_CHAT, "<StigmerAgentChat />", PAGE_FILE)}`,
  };
}
