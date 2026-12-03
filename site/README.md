# Stigmer Website

The official Stigmer product website at [stigmer.ai](https://stigmer.ai).

## Tech Stack

- **Framework**: Next.js 15 (App Router, Static Export)
- **Language**: TypeScript (strict mode)
- **Styling**: Tailwind CSS 4
- **Deployment**: a Cloudflare Worker serving the static export, via GitHub Actions, with a review site per pull request
- **Patched dependency**: `fumadocs-ui` 15.8.5 escapes only a tab label's first space, so a label like "On your machine" gave its tab an id with a space in it (stigmer#3385). `.yarn/patches/fumadocs-ui-npm-15.8.5-*.patch`, applied through `resolutions` in `package.json`, gives it 16.x's rule. Delete the patch and its resolution with the upgrade to fumadocs 16: keyed to 15.8.5, it stops applying without failing. `src/components/__tests__/mdx.test.tsx` holds the behaviour either way.

## Development

### Prerequisites

- Node.js 20+
- Yarn 4.5+ (via Corepack)

### Setup

```bash
# Enable Corepack for Yarn
corepack enable

# Install dependencies
make deps
# or: yarn install

# Start development server
make dev
# or: yarn dev
```

The site will be available at [http://localhost:3000](http://localhost:3000).

### Commands

| Command | Description |
|---------|-------------|
| `make deps` | Install dependencies |
| `make dev` | Start dev server (port 3000) |
| `make build` | Production build → `out/` |
| `make lint` | Run ESLint |
| `make typecheck` | Run TypeScript type checking |
| `make preview` | Build and serve static site locally |
| `make clean` | Remove build artifacts |

The built site's accessibility audit runs from the repository root: `make test-site` builds the site and audits a sample of its pages with axe at a phone and a desktop width (`test/site/README.md`).

The build and the dev server first run `scripts/generate-screens.ts`, which converts the screens the visual suite approves for the site (`test/visual/src/shown.ts`) into `public/screens`, a 1x and a 2x WebP each, and fails when a picture is missing, the wrong size, or over the image budget in `test/bundle-budgets.json`. `<Screen name alt />` embeds one.

The build also reads the repository's releases for the Releases page (`src/lib/releases.ts`) from GitHub's public API, and fails when it cannot, rather than build an empty page. To build offline, or when GitHub refuses the read, save the list once and name the file: `gh api "repos/stigmer/stigmer/releases?per_page=100" > /tmp/releases.json`, then `STIGMER_RELEASES_FILE=/tmp/releases.json make build`.

### Custom Port

```bash
make dev PORT=3001
```

## Project Structure

```
site/
├── public/           # Static assets
│   └── docs/         # Markdown documentation
├── src/
│   ├── app/          # Next.js App Router pages
│   ├── components/
│   │   ├── pages/    # Page compositions
│   │   ├── sections/ # Page sections (Hero, Features, etc.)
│   │   └── ui/       # Atomic components (Button, Badge)
│   ├── lib/          # Utilities and constants
│   └── theme/        # Design tokens
├── deploy/           # The deploy jobs' one tool (pinned wrangler) and their scripts
├── wrangler.jsonc    # The website's two Cloudflare Workers
├── next.config.ts    # Next.js configuration
├── tailwind.config.ts # Tailwind configuration (if needed)
└── tsconfig.json     # TypeScript configuration
```

## Deployment

One build, `.github/workflows/build.website.yaml`, makes the static export for both of its uses:

- **Production.** A merge to `main` that touches the site, the docs, the tours, a package the site links or a screen it shows runs `release.website.yaml`, which deploys the export to the Cloudflare Worker `stigmer-website` (`wrangler.jsonc`).
- **Review sites.** Every pull request that would redeploy the site gets the same build at `https://review-<pull request number>.stigmer.ai`, linked in a comment on the pull request. `preview.website.yaml` builds it with no key; `publish.website-preview.yaml`, which runs from `main`, uploads it as a version of `stigmer-website-preview`, marks it `noindex`, and closes it when the pull request is merged or closed. A pull request from a fork waits for a maintainer's approval before its review site goes up.

The deploy jobs never install the site's dependencies: they install only the pinned wrangler in `deploy/`, and `deploy/check-export-read.sh` refuses a deploy unless wrangler reads every file of the export.

## Design System

The site uses a custom design system with:

- **Colors**: Dark theme with blue primary and purple accents
- **Typography**: Geist Sans (body) and Geist Mono (code)
- **Components**: Based on shadcn/ui patterns with Radix primitives

See `src/app/globals.css` for design tokens.
