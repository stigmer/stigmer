# Stigmer Web Console

Browser-based interface for Stigmer — run agents, monitor runs, manage sessions, and browse the resource catalog.

## Development

Prerequisites: Node.js 22+ and npm.

```bash
# From the repo root — install all workspace dependencies
npm install

# Build the libraries the console imports. Needed the first time,
# and again after a library changes.
npm run build:libs

# Start the dev server (port 3000)
npm run dev -w client-apps/web
```

The dev server connects to stigmer-server at `http://localhost:7234` by default (configurable via `NEXT_PUBLIC_API_URL`). Run `stigmer up` in a separate terminal to start the API.

## Build modes

### Web-only development (hot reload)

For iterating on UI changes with instant feedback:

```bash
npm run dev -w client-apps/web
```

### Docker build (cloud deployment)

Builds a lightweight nginx container serving the static export:

```bash
docker build -f client-apps/web/Dockerfile -t stigmer-web .
```

The image has no build arguments. The container reads its settings from the
environment when it starts, so pass them to `docker run`:

```bash
docker run -p 3000:3000 \
  -e NEXT_PUBLIC_API_URL=https://api.example.com \
  -e NEXT_PUBLIC_AUTH_MODE=oidc \
  -e NEXT_PUBLIC_OIDC_ISSUER=https://your-tenant.example.com/ \
  -e NEXT_PUBLIC_OIDC_CLIENT_ID=your-client-id \
  -e NEXT_PUBLIC_OIDC_AUDIENCE=https://your-api.example.com/ \
  stigmer-web
```

[`.env.example`](.env.example) lists every setting and explains each one.

## Stack

- **Framework**: Next.js 16 (App Router) / React 19
- **Styling**: Tailwind CSS v4 / shadcn-ui
- **API**: Connect-RPC (gRPC-Web) via `@connectrpc/connect-web`
- **Proto stubs**: `@stigmer/apis` — generated TypeScript from `apis/stubs/ts/`

## Project structure

```
src/
├── app/            # Next.js routes (pages, layouts, error boundaries)
├── auth/           # Auth module (configurable: disabled or OIDC)
├── config/         # Runtime configuration and external links
├── domain/         # Console code by product area
├── lib/            # Desktop app download helper and its browser-storage keys
├── providers/      # Root providers (theme, API transport)
└── __tests__/      # Tests that cover the app as a whole
```

[`src/domain/README.md`](src/domain/README.md) says what is inside `domain/` and
where new code goes.

## Workspace dependency

This package consumes `@stigmer/apis` from `apis/stubs/ts/` via npm workspaces. If proto definitions change, regenerate stubs before starting the dev server:

```bash
make -C apis ts-stubs
```

