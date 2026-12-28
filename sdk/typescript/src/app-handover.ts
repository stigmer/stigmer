/**
 * The code that puts an agent's chat in a builder's own app: one source for
 * the text every surface hands over (the console's agent page, and anything
 * else that writes a builder's token route and chat), so each says exactly
 * the same thing and a compiler can hold all of it (the docs snippet gate
 * compiles every stack's output as whole files).
 *
 * Two files, for a server that signs people in:
 *
 *   - a token route for the builder's backend, `GET /api/stigmer-token`,
 *     answering `{ accessToken, expiresAt }` (the shape `createTokenCache`
 *     takes), minted with an admin service account's key read from
 *     `STIGMER_API_KEY`; one per stack, on the stack's standard library
 *     (Node's `node:http`, Python's `http.server`, Go's `net/http`, the JDK's
 *     `com.sun.net.httpserver`), or a Next.js route handler. A standard
 *     library route is something every reader can compile and run as it
 *     stands, and its one minting call moves into any framework;
 *   - the chat for their React app, `<AgentChat>` behind `createTokenCache`,
 *     in the light or dark of the person's system, as most apps start out.
 *     It is bare: the builder's users get a message box and Send, and each
 *     control the kit would otherwise offer them (the mode toggle, the model
 *     picker, folders and repositories, files, run settings) is one line
 *     switching it off, which the builder deletes to offer it.
 *
 * Beside them, what the builder needs to see it run: a short page that shows
 * the chat in a box with a height, and the settings file the backend reads
 * its key and development user from (`appSettingsText`). Every file is named
 * by its path in the builder's project: a Next.js app is one app, holding the
 * route, the chat and the page, so one install covers it; the other stacks'
 * backends serve a React app of its own, which holds the chat and the page.
 * The client's Node transport (`@connectrpc/connect-node`, an optional peer
 * of `@stigmer/client`) is installed only by a line whose files run
 * `@stigmer/client/node`: the Node and Next.js routes. A React app of its own
 * runs the chat in the browser and installs no transport.
 *
 * Who is signed in is the one thing Stigmer cannot know. Every route asks one
 * function, `currentUser`, which the builder replaces with their own sign-in.
 * Until then it answers the person named by `STIGMER_DEV_USER` while that is
 * set, and nobody otherwise, so a route pasted into production unchanged
 * refuses everyone rather than minting for whoever calls it. Its note asks
 * first for a user the backend has verified: Stigmer mints for whatever ID the
 * route asserts, so an ID read from an unchecked cookie or token would let
 * anyone act as anyone.
 *
 * For a server that trusts every caller (`stigmer up`), only the chat, with
 * no token at all: there is no one to sign in, and the server refuses to
 * mint. That text says it is for development.
 *
 * The text carries no secret: the key is read from the environment, and the
 * functions here never take one. Every value written into code (the
 * organization, the agent, the address) is written as a string literal by
 * `JSON.stringify`, whose escapes are valid in all five languages, so no
 * value can break out of its literal. Framework-free and import-free, so the
 * plain-Node docs gate loads the built module as it stands.
 */

/** A backend the handover writes a token route for. */
export type AppHandoverStack = "nextjs" | "node" | "python" | "go" | "java";

/** The backends, in the order a picker offers them, with their names. */
export const APP_HANDOVER_STACKS: readonly { readonly id: AppHandoverStack; readonly name: string }[] = [
  { id: "nextjs", name: "Next.js" },
  { id: "node", name: "Node" },
  { id: "python", name: "Python" },
  { id: "go", name: "Go" },
  { id: "java", name: "Java" },
];

/**
 * Which server the code talks to: `"sign-in"`, one that signs its callers in
 * (Stigmer Cloud, or a self-hosted server with sign-in turned on), where a
 * backend mints each user's token; `"local"`, one that trusts every caller,
 * where the chat sends no token and there is no backend.
 */
export type AppHandoverMode = "sign-in" | "local";

/** The language a handed-over block is written in, for highlighting. */
export type AppHandoverLanguage = "bash" | "xml" | "typescript" | "tsx" | "python" | "go" | "java";

/** A whole file to add, at its path in the builder's project. */
export interface AppHandoverSource {
  /** The file's path in the builder's project ("server.ts", "app/api/stigmer-token/route.ts"). */
  readonly file: string;
  readonly language: AppHandoverLanguage;
  /** The whole file. */
  readonly code: string;
}

/** One file to add, and what to install for it. */
export interface AppHandoverFile extends AppHandoverSource {
  /** The install command (or, for Java, the Maven dependency). */
  readonly install: string;
  readonly installLanguage: "bash" | "xml";
}

/** What the handover gives a builder. */
export interface AppHandover {
  /** The token route, for a server that signs people in; absent for a local one. */
  readonly backend?: AppHandoverFile;
  /** The chat component for their React app. */
  readonly chat: AppHandoverFile;
  /**
   * A page to try it: the chat mounted in a box with a height, beside the
   * chat in the same app (`app/agent/page.tsx` for Next.js, the React app's
   * `src/App.tsx` otherwise).
   */
  readonly page: AppHandoverSource;
  /** Where the page opens once the app runs: `"/agent"` for Next.js, `"/"` for a React app of its own. */
  readonly pagePath: string;
  /**
   * Whether the backend and the chat are one app (Next.js), so one install
   * covers both (`backend.install`); otherwise each file names its own.
   */
  readonly oneApp: boolean;
  /**
   * The settings file the backend reads (`.env.local` for Next.js, `.env`
   * otherwise), for a server that signs people in; its text is
   * {@link appSettingsText}'s. Absent for a local server, which needs none.
   */
  readonly settingsFile?: string;
  /**
   * Whether the backend reads {@link settingsFile} as handed over: Next.js
   * loads `.env.local` itself, and the Node route's run line passes
   * `--env-file=.env`. Python's, Go's and Java's routes read their
   * environment, so the values must reach it some other way. Absent for a
   * local server.
   */
  readonly readsSettingsFile?: boolean;
}

/** What {@link buildAppHandover} writes the code for. */
export interface AppHandoverInput {
  readonly mode: AppHandoverMode;
  /** The backend, for the token route. The chat is the same for every stack. */
  readonly stack: AppHandoverStack;
  /** The Stigmer API's public address, `https://…` or `http://…`. */
  readonly baseUrl: string;
  /** The organization's slug. */
  readonly org: string;
  /** The agent's slug. */
  readonly agent: string;
  /**
   * The tag of the agent the chat asks for (`"stable"`): each new
   * conversation starts on the version holding it then. Empty or absent,
   * the chat asks for the agent's current version and the code is exactly
   * as without this field.
   */
  readonly agentVersion?: string;
  /**
   * A published release of the SDKs (`"0.1.3"`), named in Java's Maven
   * dependency. Without one, the dependency takes the newest 0.x release and
   * says where to find it to pin it.
   */
  readonly sdkVersion?: string;
}

/** The path every token route serves and the chat fetches. */
export const APP_TOKEN_ROUTE = "/api/stigmer-token";

/** The environment variable the routes read the service account's key from. */
export const APP_API_KEY_VARIABLE = "STIGMER_API_KEY";

/** The environment variable naming the person a route signs in until the builder's own sign-in replaces it. */
export const APP_DEV_USER_VARIABLE = "STIGMER_DEV_USER";

/** The chat component's name, as the builder mounts it: `<StigmerAgentChat />`. */
export const APP_CHAT_COMPONENT = "StigmerAgentChat";

/** The port a standard-library route listens on when `PORT` is unset. */
export const APP_TOKEN_ROUTE_PORT = 3001;

/** What the settings file holds in place of the key while the key is not on screen: where the key goes. */
export const APP_API_KEY_PLACEHOLDER = "<paste your service account's key here>";

/** What the settings file holds in place of the developer's email while it is not known. */
export const APP_DEV_USER_PLACEHOLDER = "<your email>";

/** The values {@link appSettingsText} writes, each a placeholder when absent. */
export interface AppSettingsValues {
  /** The service account's key, while it is on screen; never stored. */
  readonly apiKey?: string;
  /** The email of the person the route signs in until the app has a sign-in of its own. */
  readonly devUser?: string;
}

/**
 * The backend's settings file (`AppHandover.settingsFile`): the service
 * account's key, and the person the route signs in while the app has no
 * sign-in of its own. A value not given is a placeholder that says what
 * goes there. A line break in a value is dropped, so a value is one line.
 *
 * @example
 * ```typescript
 * appSettingsText({ devUser: "ada@acme.example" });
 * // STIGMER_API_KEY=<paste your service account's key here>
 * // STIGMER_DEV_USER=ada@acme.example
 * ```
 */
export function appSettingsText(values: AppSettingsValues = {}): string {
  const line = (value: string | undefined, placeholder: string) =>
    value === undefined || value.trim() === "" ? placeholder : value.replace(/[\r\n]/g, "");
  return [
    `${APP_API_KEY_VARIABLE}=${line(values.apiKey, APP_API_KEY_PLACEHOLDER)}`,
    `${APP_DEV_USER_VARIABLE}=${line(values.devUser, APP_DEV_USER_PLACEHOLDER)}`,
    "",
  ].join("\n");
}

/**
 * The code that puts `org/agent`'s chat in a builder's app, for their stack.
 *
 * @throws {Error} when `baseUrl` is not an absolute `http://` or `https://` address
 *
 * @example
 * ```typescript
 * import { buildAppHandover } from "@stigmer/client";
 *
 * const { backend, chat, page } = buildAppHandover({
 *   mode: "sign-in",
 *   stack: "node",
 *   baseUrl: "https://api.stigmer.ai",
 *   org: "acme",
 *   agent: "variance-reporter",
 * });
 * // backend.file === "server.ts"; chat.file === "src/StigmerAgentChat.tsx"; page.file === "src/App.tsx"
 * ```
 */
export function buildAppHandover(input: AppHandoverInput): AppHandover {
  const server = serverOf(input.baseUrl);
  const version = input.agentVersion?.trim() ?? "";
  const code: Code =
    version === ""
      ? { org: lit(input.org), agentRef: lit(`${input.org}/${input.agent}`), agentDeclaration: "", server }
      : {
          org: lit(input.org),
          agentRef: "AGENT",
          agentDeclaration: `
// The agent at its tag ${lit(version)}: each new conversation starts on the
// version holding the tag then. Delete version to follow its current version.
const AGENT = { org: ${lit(input.org)}, slug: ${lit(input.agent)}, version: ${lit(version)} };
`,
          server,
        };
  const app = APPS[input.stack];
  const where = { page: app.page, pagePath: app.pagePath, oneApp: app.oneApp };
  if (input.mode === "local") return { chat: localChat(code, app.chatFile), ...where };
  return {
    backend: backendFor(input.stack, code, input.sdkVersion),
    chat: signInChat(code, app.chatFile),
    ...where,
    settingsFile: app.settingsFile,
    readsSettingsFile: READS_SETTINGS_FILE[input.stack],
  };
}

/** What every file is written from, each value already a string literal. */
interface Code {
  readonly org: string;
  /** What the chat's `agent` names: the `"org/slug"` literal, or `AGENT` when a version is asked for. */
  readonly agentRef: string;
  /** The chat file's `AGENT` constant, with the version it asks for; empty when it asks for none. */
  readonly agentDeclaration: string;
  readonly server: Server;
}

/** The API's address as each SDK takes it. */
interface Server {
  /** The URL literal, for the TypeScript clients. */
  readonly url: string;
  /** The gRPC target literal (`host:port`), for Go, Python and Java. */
  readonly target: string;
  /** Whether the address is `http://`, which Go, Python and Java must be told. */
  readonly plaintext: boolean;
}

function serverOf(baseUrl: string): Server {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`buildAppHandover: baseUrl must be an absolute address, like https://api.stigmer.ai (got ${JSON.stringify(baseUrl)})`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`buildAppHandover: baseUrl must be http:// or https:// (got ${JSON.stringify(baseUrl)})`);
  }
  const plaintext = url.protocol === "http:";
  // The server answers gRPC and Connect on one port, so the target is the
  // address's own host and port; a URL leaves out a port its scheme implies.
  const port = url.port !== "" ? url.port : plaintext ? "80" : "443";
  const origin = `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "")}`;
  return { url: lit(origin), target: lit(`${url.hostname}:${port}`), plaintext };
}

/** A string literal for any of the five languages. */
function lit(value: string): string {
  return JSON.stringify(value);
}

/** Each stack's route; a typed record, so a stack without one fails to compile. */
const BACKENDS: Record<AppHandoverStack, (code: Code, sdkVersion: string | undefined) => AppHandoverFile> = {
  // One app: its one install covers the route, the chat and the page.
  nextjs: (code) => ({ install: NEXT_APP_INSTALL, installLanguage: "bash", file: "app/api/stigmer-token/route.ts", language: "typescript", code: nextRoute(code) }),
  node: (code) => ({ install: "npm install @stigmer/client @connectrpc/connect-node", installLanguage: "bash", file: "server.ts", language: "typescript", code: nodeRoute(code) }),
  python: (code) => ({ install: "pip install stigmer-sdk", installLanguage: "bash", file: "stigmer_token.py", language: "python", code: pythonRoute(code) }),
  go: (code) => ({ install: "go get go.stigmer.ai/sdk", installLanguage: "bash", file: "main.go", language: "go", code: goRoute(code) }),
  java: (code, sdkVersion) => ({ install: mavenDependency(sdkVersion), installLanguage: "xml", file: "StigmerToken.java", language: "java", code: javaRoute(code) }),
};

function backendFor(stack: AppHandoverStack, code: Code, sdkVersion: string | undefined): AppHandoverFile {
  return BACKENDS[stack](code, sdkVersion);
}

/** Whether each stack's route, run as it says, reads the settings file itself. */
const READS_SETTINGS_FILE: Record<AppHandoverStack, boolean> = {
  nextjs: true,
  node: true,
  python: false,
  go: false,
  java: false,
};

/** Where a stack's app keeps the chat and the page that tries it, and the settings file its backend reads. */
interface AppSide {
  readonly oneApp: boolean;
  readonly chatFile: string;
  readonly page: AppHandoverSource;
  readonly pagePath: string;
  readonly settingsFile: string;
}

/** A Next.js app: the route, the chat and a page of its own, one app; Next.js reads `.env.local` itself. */
const NEXT_APP: AppSide = {
  oneApp: true,
  chatFile: `components/${APP_CHAT_COMPONENT}.tsx`,
  page: {
    file: "app/agent/page.tsx",
    language: "tsx",
    code: `import { ${APP_CHAT_COMPONENT} } from "@/components/${APP_CHAT_COMPONENT}";

export default function AgentPage() {
  return (
    <main style={{ height: "100vh" }}>
      <${APP_CHAT_COMPONENT} />
    </main>
  );
}
`,
  },
  pagePath: "/agent",
  settingsFile: ".env.local",
};

/** A React app of its own (as `npm create vite` makes one) beside a backend: the chat and its root page in `src`. */
const REACT_APP: AppSide = {
  oneApp: false,
  chatFile: `src/${APP_CHAT_COMPONENT}.tsx`,
  page: {
    file: "src/App.tsx",
    language: "tsx",
    code: `import { ${APP_CHAT_COMPONENT} } from "./${APP_CHAT_COMPONENT}";

export default function App() {
  return (
    <main style={{ height: "100vh" }}>
      <${APP_CHAT_COMPONENT} />
    </main>
  );
}
`,
  },
  pagePath: "/",
  settingsFile: ".env",
};

/** Each stack's app side; a typed record, so a stack without one fails to compile. */
const APPS: Record<AppHandoverStack, AppSide> = {
  nextjs: NEXT_APP,
  node: REACT_APP,
  python: REACT_APP,
  go: REACT_APP,
  java: REACT_APP,
};

/** A version is pinned only when it is a plain release; anything else (a dev build) is not on Maven Central. */
const RELEASE = /^\d+\.\d+\.\d+$/;

function mavenDependency(sdkVersion: string | undefined): string {
  const pinned = sdkVersion !== undefined && RELEASE.test(sdkVersion);
  return [
    ...(pinned ? [] : ["<!-- The newest 0.x release. Pin the one you test with: https://central.sonatype.com/artifact/ai.stigmer/stigmer-sdk -->"]),
    "<dependency>",
    "  <groupId>ai.stigmer</groupId>",
    "  <artifactId>stigmer-sdk</artifactId>",
    `  <version>${pinned ? sdkVersion : "[0.1,1.0)"}</version>`,
    "</dependency>",
  ].join("\n");
}

const CURRENT_USER_NOTE = [
  "Replace this with your own sign-in. Return only a user your backend has",
  "verified, never an ID from a cookie or token it hasn't checked: anyone",
  "could put another person's ID there and act as them. Return nobody when",
  "no one is signed in. Until you replace it, it signs in the email in",
  "STIGMER_DEV_USER while that is set, and nobody otherwise.",
];

const REFUSED = "Stigmer refused the token; the reason is in your server's log.";

function nodeRoute({ org, server }: Code): string {
  return `// Your backend's Stigmer token route. GET /api/stigmer-token answers the
// signed-in person's token, { accessToken, expiresAt }, which the chat in
// your app asks for. Run it with: npx tsx --env-file=.env server.ts
import { createServer, type IncomingMessage } from "node:http";
import { createNodeClient } from "@stigmer/client/node";

const ORG = ${org};

// The service account's key, never sent to a browser.
const stigmer = createNodeClient({
  baseUrl: ${server.url},
  apiKey: process.env.STIGMER_API_KEY!,
});

interface User {
  id: string;
  email?: string;
  name?: string;
}

${CURRENT_USER_NOTE.map((l) => `// ${l}`).join("\n")}
function currentUser(req: IncomingMessage): User | null {
  const devUser = process.env.STIGMER_DEV_USER;
  return devUser ? { id: devUser, email: devUser } : null;
}

createServer(async (req, res) => {
  if (req.method !== "GET" || req.url !== "/api/stigmer-token") {
    res.writeHead(404).end();
    return;
  }
  const user = currentUser(req);
  if (!user) {
    res.writeHead(401, { "content-type": "text/plain" }).end("Nobody is signed in.");
    return;
  }
  try {
    const { accessToken, expiresAt } = await stigmer.tokens.mintUserToken({
      org: ORG,
      userId: user.id,
      userEmail: user.email,
      userName: user.name,
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ accessToken, expiresAt: expiresAt.toISOString() }));
  } catch (err) {
    console.error(err);
    res.writeHead(502, { "content-type": "text/plain" }).end(${lit(REFUSED)});
  }
}).listen(Number(process.env.PORT ?? ${APP_TOKEN_ROUTE_PORT}));
`;
}

function nextRoute({ org, server }: Code): string {
  return `// Your app's Stigmer token route. GET /api/stigmer-token answers the
// signed-in person's token, { accessToken, expiresAt }, which the chat asks for.
import { createNodeClient } from "@stigmer/client/node";

// Every request answers for whoever is signed in: never prerender it.
export const dynamic = "force-dynamic";

const ORG = ${org};

// The service account's key, never sent to a browser.
const stigmer = createNodeClient({
  baseUrl: ${server.url},
  apiKey: process.env.STIGMER_API_KEY!,
});

interface User {
  id: string;
  email?: string;
  name?: string;
}

${CURRENT_USER_NOTE.map((l) => `// ${l}`).join("\n")}
async function currentUser(request: Request): Promise<User | null> {
  const devUser = process.env.STIGMER_DEV_USER;
  return devUser ? { id: devUser, email: devUser } : null;
}

export async function GET(request: Request): Promise<Response> {
  const user = await currentUser(request);
  if (!user) return new Response("Nobody is signed in.", { status: 401 });
  try {
    const { accessToken, expiresAt } = await stigmer.tokens.mintUserToken({
      org: ORG,
      userId: user.id,
      userEmail: user.email,
      userName: user.name,
    });
    return Response.json({ accessToken, expiresAt: expiresAt.toISOString() });
  } catch (err) {
    console.error(err);
    return new Response(${lit(REFUSED)}, { status: 502 });
  }
}
`;
}

function pythonRoute({ org, server }: Code): string {
  const insecure = server.plaintext ? ", insecure=True" : "";
  return `"""Your backend's Stigmer token route.

GET /api/stigmer-token answers the signed-in person's token,
{ accessToken, expiresAt }, which the chat in your app asks for.
Run it with: python stigmer_token.py
"""

import json
import logging
import os
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from stigmer import StigmerClient

ORG = ${org}

# The service account's key, never sent to a browser.
client = StigmerClient(os.environ["STIGMER_API_KEY"], base_url=${server.target}${insecure})


@dataclass
class User:
    id: str
    email: str | None = None
    name: str | None = None


def current_user(request: BaseHTTPRequestHandler) -> User | None:
    """${CURRENT_USER_NOTE.join("\n    ")}
    """
    dev_user = os.environ.get("STIGMER_DEV_USER")
    return User(id=dev_user, email=dev_user) if dev_user else None


class TokenRoute(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path != "/api/stigmer-token":
            self.send_error(404)
            return
        user = current_user(self)
        if user is None:
            self.answer(401, "text/plain", b"Nobody is signed in.")
            return
        try:
            token = client.tokens.mint_user_token(
                org=ORG, user_id=user.id, user_email=user.email, user_name=user.name
            )
        except Exception:
            logging.exception("minting a Stigmer token")
            self.answer(502, "text/plain", ${lit(REFUSED)}.encode())
            return
        body = {"accessToken": token.access_token, "expiresAt": token.expires_at.isoformat()}
        self.answer(200, "application/json", json.dumps(body).encode())

    def answer(self, status: int, content_type: str, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "${APP_TOKEN_ROUTE_PORT}"))
    ThreadingHTTPServer(("", port), TokenRoute).serve_forever()
`;
}

function goRoute({ org, server }: Code): string {
  const insecure = server.plaintext ? ",\n\t\tstigmer.WithInsecure()," : ",";
  return `// Your backend's Stigmer token route. GET /api/stigmer-token answers the
// signed-in person's token, { accessToken, expiresAt }, which the chat in
// your app asks for. Run it with: go run .
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	stigmer "go.stigmer.ai/sdk"
)

const org = ${org}

type user struct{ ID, Email, Name string }

${CURRENT_USER_NOTE.map((l) => `// ${l}`).join("\n")}
func currentUser(r *http.Request) *user {
	if devUser := os.Getenv("STIGMER_DEV_USER"); devUser != "" {
		return &user{ID: devUser, Email: devUser}
	}
	return nil
}

func main() {
	// The service account's key, never sent to a browser.
	client, err := stigmer.NewClient(
		stigmer.WithAPIKey(os.Getenv("STIGMER_API_KEY")),
		stigmer.WithBaseURL(${server.target})${insecure}
	)
	if err != nil {
		log.Fatal(err)
	}
	defer client.Close()

	http.HandleFunc("GET /api/stigmer-token", func(w http.ResponseWriter, r *http.Request) {
		u := currentUser(r)
		if u == nil {
			http.Error(w, "Nobody is signed in.", http.StatusUnauthorized)
			return
		}
		token, err := client.Tokens.MintUserToken(r.Context(), &stigmer.MintUserTokenInput{
			Org:       org,
			UserID:    u.ID,
			UserEmail: u.Email,
			UserName:  u.Name,
		})
		if err != nil {
			log.Print(err)
			http.Error(w, ${lit(REFUSED)}, http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{
			"accessToken": token.AccessToken,
			"expiresAt":   token.ExpiresAt.Format(time.RFC3339),
		})
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "${APP_TOKEN_ROUTE_PORT}"
	}
	log.Fatal(http.ListenAndServe(":"+port, nil))
}
`;
}

function javaRoute({ org, server }: Code): string {
  const insecure = server.plaintext ? "\n                .insecure()" : "";
  return `// Your backend's Stigmer token route. GET /api/stigmer-token answers the
// signed-in person's token, { accessToken, expiresAt }, which the chat in
// your app asks for.
import ai.stigmer.sdk.MintUserTokenInput;
import ai.stigmer.sdk.MintUserTokenResult;
import ai.stigmer.sdk.StigmerClient;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

public class StigmerToken {
    static final String ORG = ${org};

    record User(String id, String email, String name) {}

${CURRENT_USER_NOTE.map((l) => `    // ${l}`).join("\n")}
    static User currentUser(HttpExchange exchange) {
        String devUser = System.getenv("STIGMER_DEV_USER");
        return devUser == null || devUser.isEmpty() ? null : new User(devUser, devUser, null);
    }

    public static void main(String[] args) throws IOException {
        // The service account's key, never sent to a browser.
        StigmerClient client = StigmerClient.builder(System.getenv("STIGMER_API_KEY"))
                .baseUrl(${server.target})${insecure}
                .build();

        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "${APP_TOKEN_ROUTE_PORT}"));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/api/stigmer-token", exchange -> {
            if (!exchange.getRequestMethod().equals("GET") || !exchange.getRequestURI().getPath().equals("/api/stigmer-token")) {
                answer(exchange, 404, "text/plain", "Not found.");
                return;
            }
            User user = currentUser(exchange);
            if (user == null) {
                answer(exchange, 401, "text/plain", "Nobody is signed in.");
                return;
            }
            MintUserTokenResult token;
            try {
                token = client.tokens().mintUserToken(MintUserTokenInput.builder()
                        .org(ORG)
                        .userId(user.id())
                        .userEmail(user.email())
                        .userName(user.name())
                        .build());
            } catch (RuntimeException err) {
                err.printStackTrace();
                answer(exchange, 502, "text/plain", ${lit(REFUSED)});
                return;
            }
            // A token and an ISO 8601 instant hold no character JSON escapes.
            answer(exchange, 200, "application/json",
                    "{\\"accessToken\\":\\"" + token.accessToken() + "\\",\\"expiresAt\\":\\"" + token.expiresAt() + "\\"}");
        });
        server.start();
    }

    static void answer(HttpExchange exchange, int status, String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", contentType);
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }
}
`;
}

/** The chat's install: browser code only, so no Node transport. */
const CHAT_INSTALL = "npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react";

/** A Next.js app's one install: the chat's, and the transport its route runs on `@stigmer/client/node`. */
const NEXT_APP_INSTALL = `${CHAT_INSTALL} @connectrpc/connect-node`;

/**
 * The chat element both chat files mount, at its place in them: the agent,
 * the line that keeps the conversation over a reload (stigmer/stigmer#4011),
 * then one line per part the kit offers an app's users by default, each
 * switched off: the composer's controls, then the run screen's summary and
 * download (stigmer/stigmer#3628). "How it got there" stays: it shows the
 * app's own tools at work. Your users get the conversation, a message box
 * and Send; a developer deletes a line to offer its part.
 */
function bareChat(agentRef: string): string {
  return `<AgentChat
        agent={${agentRef}}
        // A reload shows the same conversation, in this browser tab. Delete to always start new.
        rememberSession
        // Your users get the conversation, a message box and Send. Each line below
        // hides one part of the chat from them; delete a line to offer it.
        showInteractionModePicker={false}
        showModelSelector={false}
        enableWorkspace={false}
        enableFiles={false}
        showRunSettings={false}
        showSessionSummary={false}
        transcriptExport={false}
      />`;
}

/**
 * The provider's look, written once for both chat files: light, the kit's own
 * default, because this writer never sees the app (stigmer/stigmer#3627). The
 * setup guide sets the app's own mode when the app has a dark theme.
 */
const COLOR_MODE = `// "light" fits most apps. Use "dark", "system" to follow the person's
    // computer, or your app's own theme value if it switches.
    <StigmerProvider client={stigmer} colorMode="light">`;

function signInChat({ agentRef, agentDeclaration, server }: Code, file: string): AppHandoverFile {
  return {
    install: CHAT_INSTALL,
    installLanguage: "bash",
    file,
    language: "tsx",
    code: `"use client";

// The agent's chat, for the person signed in to your app. Mount it as
// <StigmerAgentChat /> in a box with a height: it fills the box.
import { Stigmer, createTokenCache } from "@stigmer/client";
import { AgentChat, StigmerProvider } from "@stigmer/react-sdk/chat";
import "@stigmer/react-sdk/styles.css";

// Your backend's token route. A backend apart from this app is reached
// through this app's proxy, or by its full address.
const TOKEN_ROUTE = ${lit(APP_TOKEN_ROUTE)};

// Asks your backend for a token once, and again a minute before it expires.
// When your user signs out, call tokens.invalidate(), or the next person sees their chat.
const tokens = createTokenCache(async () => {
  const res = await fetch(TOKEN_ROUTE);
  if (!res.ok) throw new Error(\`\${TOKEN_ROUTE} answered \${res.status}: \${await res.text()}\`);
  return res.json();
});

const stigmer = new Stigmer({
  baseUrl: ${server.url},
  getAccessToken: tokens.getAccessToken,
});
${agentDeclaration}
export function ${APP_CHAT_COMPONENT}() {
  return (
    ${COLOR_MODE}
      ${bareChat(agentRef)}
    </StigmerProvider>
  );
}
`,
  };
}

function localChat({ agentRef, agentDeclaration, server }: Code, file: string): AppHandoverFile {
  return {
    install: CHAT_INSTALL,
    installLanguage: "bash",
    file,
    language: "tsx",
    code: `"use client";

// Development only. This Stigmer runs on your computer and trusts every
// caller, so your app talks to it with no sign-in while you build. Going
// live needs a Stigmer that signs people in, and a token route.
//
// The agent's chat. Mount it as <StigmerAgentChat /> in a box with a
// height: it fills the box.
import { Stigmer } from "@stigmer/client";
import { AgentChat, StigmerProvider } from "@stigmer/react-sdk/chat";
import "@stigmer/react-sdk/styles.css";

const stigmer = new Stigmer({
  baseUrl: ${server.url},
  getAccessToken: () => null,
});
${agentDeclaration}
export function ${APP_CHAT_COMPONENT}() {
  return (
    ${COLOR_MODE}
      ${bareChat(agentRef)}
    </StigmerProvider>
  );
}
`,
  };
}
