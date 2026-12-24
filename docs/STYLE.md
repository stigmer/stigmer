# Stigmer documentation style guide

This guide defines the writing conventions for all Stigmer documentation.
Automated enforcement is handled by Vale (`.vale.ini`) and Prettier
(`.prettierrc`). Pre-commit hooks run both tools on every commit.

## Audience

Stigmer documentation is written for **the developer adding agents to their
product**---an engineer who integrates Stigmer into what they ship. Every page
should answer: _"Does that developer need this to understand or integrate
Stigmer?"_ Who they are, and the words that describe Stigmer to them, are in
[`docs/vocabulary.md`](vocabulary.md), "What Stigmer is, and who it is for".

Do not write for casual end users. Assume readers are comfortable with APIs,
CLIs, and infrastructure concepts.

## Domain terminology

All Stigmer term definitions, capitalization rules, and context-specific usage
guidance live in [`docs/vocabulary.md`](vocabulary.md). That file is the single
source of truth.

**Short version**: capitalize Stigmer domain terms (Agent, Skill, Routine,
Session, etc.) when they refer to the platform concept. Lowercase when used
generically. Use the canonical forms (gRPC, ID, IDs). Vale enforces these
automatically via `vale/styles/Stigmer/terms.yml`.

See the vocabulary guide for the full term list, user-facing alternatives per
writing context, and good/bad examples.

## Headings

- Use **sentence casing**: capitalize only the first word and proper nouns.
  - _How to create an Agent_ (correct)
  - _How To Create An Agent_ (incorrect)
- Use **infinitive verb forms** for how-to titles.
  - _How to share an Agent_ (correct)
  - _Sharing an Agent_ (incorrect)
- Do not end headings with punctuation.

## Code blocks

- Always specify a language hint: ` ```go `, ` ```typescript `, ` ```yaml `,
  ` ```bash `, etc.
- Use `bash` (not `shell` or `sh`) for terminal commands.
- Prefix commands with `$` only when showing both the command and its output.
  Omit `$` for copy-pasteable command blocks.
- Keep blocks short. If a block exceeds 30 lines, break it into smaller pieces
  with explanatory prose between them.

### YAML blocks are contract-validated

Every ` ```yaml ` block in `docs/` is checked against the real proto contracts
by `make check-docs-yaml` (CI-enforced). A block must be one of:

1. **A resource manifest** — starts with `apiVersion:`/`kind:`. Validated
   automatically; no annotation needed.
2. **An anchored fragment** — a snippet of a larger resource. Tell the gate what
   it is a fragment of via the fence info string:
   - ` ```yaml validate-as="Agent" ` — body holds top-level resource fields
     (`spec:`, `status:`, ...)
   - ` ```yaml validate-as="Agent.spec" ` — body holds spec-level fields

   Absent fields are fine; unknown or misshapen fields fail the build.

3. **Explicitly skipped** — ` ```yaml no-validate="reason" `, only for blocks
   that are not resource YAML at all (e.g. frontmatter examples like the one
   below). The reason is mandatory.

Anything else fails the build. Consequences for authors: use full proto enum
names, never invent fields. Content that is markdown-with-frontmatter (like a
`SKILL.md` listing) belongs in a ` ```md ` fence, not ` ```yaml `. Output fences
on step pages have the same gate: see
[Output is held to what Stigmer prints](#output-is-held-to-what-stigmer-prints).

Manifests are additionally held to **platform-parity protovalidate rules**
(stigmer/stigmer#305): the rules the platform itself evaluates when the resource
is applied — required fields, value lists, name patterns. Anchored fragments are
never rule-checked — partial-by-intent is their point. Run
`make report-docs-yaml-rules` for the rule findings as a report that never
fails.

### Output is held to what Stigmer prints

Output on a page is what Stigmer prints, never typed by hand. A ` ```text `
fence of output names the golden that the test beside the printing code writes
by running it (the CLI's command suites, the runner's, the server's, a plugin's
hook), as a path from the repository root:
` ```text output="client-apps/cli/src/commands/__tests__/__goldens__/docs-install-a-plugin-push.txt" `.
`site/src/lib/__tests__/docs-output.test.ts` holds the two equal, so a change to
what Stigmer prints fails until the page moves in the same pull request. Name a
new golden `docs-<page>-<what>.txt`, write it with `npx vitest run -u` in its
package, and paste it in; a golden outside the docs lane's paths fails until
`scripts/ci-lanes.mjs` watches it.

On a `how-to` or `tutorial` page, every ` ```text ` fence carries exactly one
of:

1. `output="<golden>"`: output, held by equality with that file;
2. `held-by="<file>"`: output another test already holds, such as an install
   smoke that reads the fence with `firstFence`; the file must name the page;
3. `not-output="<reason>"`: not output at all (a prompt to paste, hosts to type,
   the form of an id). The reason is mandatory.

A titled fence is a file the reader writes and needs none, and a fence with no
language fails: give output `text`. To show part of the output, keep runs of its
consecutive lines and put a line that is only `…` wherever lines are left out,
first and last lines included: a fence that starts or ends mid-output marks it.
Blank lines and trailing spaces are not compared. A ` ```json ` fence with
`output=` is compared as data, so a body the server sends on one line can be
shown readable.

### Code examples compile

Every ` ```typescript `, ` ```tsx `, ` ```go `, ` ```python ` and ` ```java `
block in `docs/` is compiled against the SDK it shows by
`make check-docs-snippets` (CI lane `ci.docs-snippets`). A block is one of:

1. **A whole file** — titled with its file name
   (` ```typescript title="client.ts" `, the title's extension its language's
   own), or a complete program (a Go `package` clause, a Java class). Compiled
   as it stands. A relative import (`./client.js`) reads the nearest titled
   block above it on the same page.
2. **A fragment** — a few statements, compiled with what every page may take as
   given and what the page shows:
   - the client, under the names every page uses: `stigmer` (or `client`) in
     TypeScript, `client` and `ctx` in Go, `client` in Python and Java. On the
     React, React core and Ink pages, a name the entry in the page's "Import
     from" line exports is in scope too, and `react`'s; a block there may import
     only the kit and its peer dependencies, the packages its reader installs.
     On the theme pages, the React kit's and the tokens' names are. Nothing else
     is given: never an `id` or an `org`.
   - the page's **prelude**: a visible block marked ` ```go prelude ` (one per
     language) holding the imports the page's examples share, shown once where
     the reader looks for them, typically under an "imports" heading. It is
     never compiled alone, and a prelude with no fragment of its language on the
     page fails.
   - the block's own **hidden setup**: lines above a `// ---cut---` marker
     (`# ---cut---` in Python) that the site, the copy button and the markdown
     exports never show. Setup holds declarations only: a name the prose
     introduced (`declare const user: PlatformUser;`, `var user PlatformUser`,
     `user = PlatformUser()`, a Java field), with its real type (never `any` or
     `Any`, which hides what the compiler should check), and only the imports
     those declarations need. An import the visible code uses is shown, in the
     block or the page's prelude, never hidden. Never logic the reader needs to
     understand the example: if the hidden lines carry meaning, they belong in
     the body. The one exception is a generated reference's **Signature**, whose
     setup imports the types it names: a signature is read, not copied, and its
     generator writes those lines.
3. **Explicitly skipped** — ` ```go no-compile="reason" `, for pseudo-code, a
   sketch with elided arguments, or a wrong value shown beside a right one. The
   reason is mandatory and says why.

An example that returns a value is the function it belongs to: write the
`func provisionUser(...)` or the Java method, so the reader sees what it returns
to, never a bare `return "", err`.

A kit's `@example` (the TSDoc in `sdk/react`, `sdk/react-core` and `sdk/ink`,
rendered on its reference page) holds **no hidden setup**: it also ships in the
kit's type declarations, where an editor shows it on hover, whole. The
generators refuse a `---cut---` line in one. What it takes as given is written
in it, in this order:

1. a literal, for an id or a name the reader types: `org: "acme"`,
   `slug: "reviewer"`;
2. a small component named for its job, when it needs an object the reader got
   elsewhere, awaits an action, or renders next to a hook: the givens are its
   typed props, the hook is called at its top, and an action runs in a handler,
   never after a hook at the top level;
3. a prop or plain markup for the host app's own things
   (`onOpen: (href: string) => void`, never `router` or `navigate`;
   `<p>Loading…</p>`, never a `Skeleton` the kit does not export).

It imports what the reader imports: a proto type from its `@stigmer/apis/…`
module, a client type from `@stigmer/client`, and nothing for a name the page's
entry exports.

The fences allowed to fail today are listed in
`test/docs-snippets-known-failing.json`, by page and by the digest of their
text. The list may only shrink: a changed block leaves it and must compile, and
a block fixed while listed fails the gate until `--prune` drops it. Never add to
it.

## Classify every page

Every hand-authored page has an entry in `docs/_inventory/classification.yaml`,
checked in CI by `make check-docs-inventory`. The entry records three decisions:
**fate** (does the page survive the docs revamp, and how), **diataxis**
(tutorial, how-to, explanation, reference, or landing — one type per page, never
mixed), and **medium**.

Prose and code are the substrate of every page, not a medium. `medium` names the
page's demonstration centerpiece, if it has one. Pick it with this rule, first
"yes" wins:

1. Is it structure rather than a screen? → `diagram`
2. Must the reader manipulate it to learn? → `interactive`
3. Does nothing change across frames? → `still`
4. Does the reader act in sequence at their own pace? → `screenshot-journey`
5. Is the timing or sequence itself the lesson? → `animated-tour`
6. Otherwise → `none`

Show the product as a real screen wherever a screen can show it. A reader knows
a screen at a glance, and has to learn a drawing before it says anything. A
drawing is for structure no screen shows (where Stigmer sits between your app
and your model provider, how work reaches a runner), and it stays to a few
boxes.

Reserve `animated-tour` for genuine demonstrations — a capability that must be
seen working. Getting-started journeys and console procedures are
`screenshot-journey`: the reader compares their own screen against the depicted
one and sets the pace.

A page shows a screen only as a picture the visual suite draws. Put the values
the page prints and the picture shows in the page's example in
`test/visual/src/docs-examples.ts`, add an entry to the shown list in
`test/visual/src/shown.ts` (a gallery scene, cropped with `clip` to the part of
the screen the step acts on), mint it with `make test-visual UPDATE=1`, and
embed it with `<Screen>` right after the step it shows (see [Screen](#screen)).
When the product's look changes, the suite fails until the picture is drawn
again, and the redrawn picture reaches the site in the same pull request; when
the page's words change, the site's `docs-screens` test fails until the example
changes with them. Never add a screenshot captured by hand, not even as a
placeholder: it goes stale with no signal. Navigation and other sites' screens
stay prose.

`still` and `screenshot-journey` are held, not only planned:
`make check-docs-inventory` fails a page of either medium with no `<Screen>`,
and a page of any other medium with one. A page still waiting for its pictures
is listed with its reason in `OWED_PICTURES` (`site/src/lib/docs-inventory.ts`),
and leaves the list in the change that pictures it. For an `animated-tour` page
with no recording yet, as for `diagram`, `medium` remains the page's target.

An `interactive` page embeds the kit live with `<Live>` or `<ThemePlayground>`
(see [Live](#live)): a gallery scene the visual suite draws, framed in its docs
mode, where a scripted server answers a reader's send, approval and Stop. Never
build a demo of your own for a page: a demo kept beside the product goes stale
the way a captured screenshot does.

An `animated-tour` page about the terminal embeds `<TerminalRecording>` (see
[TerminalRecording](#terminalrecording)): the terminal kit's own frames, drawn
over a story of the scenario catalogue one event at a time and held by the kit's
tests. Never record a terminal by hand for a page. An `animated-tour` page with
no recording to play stays prose, code, and diagrams until it has one. A page of
steps of any medium may also play one, right after the step whose output is the
CLI's session; its other commands are followed by the output to expect, as text
([Output is held to what Stigmer prints](#output-is-held-to-what-stigmer-prints)).

Generated pages (the `cli/commands/`, `sdk/react/`, `sdk/resources/`,
`sdk/ink/`, and `sdk/theme/` reference sets) are covered by cohort rules in the
same file and need no per-page entry.

When you add a page, add its entry. When you delete or move a page, update its
entry (remove it, or re-key it) in the same commit. CI fails on any mismatch and
names the page.

## MDX components

Custom components are available in all `.mdx` files without imports. Use them to
improve readability and structure.

### Callouts

Highlight important information with a colored sidebar and icon. Supported
types: `info`, `warn` (or `warning`), `error`, `success`.

```mdx
<Callout type="info">General information the reader should know.</Callout>
<Callout type="warn">Something the reader should be cautious about.</Callout>
<Callout type="error">A critical warning or breaking change.</Callout>
<Callout type="success">A positive outcome or confirmation.</Callout>
```

### Cards

Link card grids for navigation hubs and landing pages.

```mdx
<Cards>
  <Card href="/docs/agents" title="Agents">
    What an Agent is, and the parts it is made of.
  </Card>
  <Card href="/docs/getting-started/quickstart" title="Quickstart">
    Install Stigmer and run your first Agent in under five minutes.
  </Card>
</Cards>
```

### Tabs

Show alternative content (install methods, platform-specific instructions).

```mdx
<Tabs items={["npm", "yarn", "pnpm"]}>
  <Tab value="npm">npm install @stigmer/client</Tab>
  <Tab value="yarn">yarn add @stigmer/client</Tab>
  <Tab value="pnpm">pnpm add @stigmer/client</Tab>
</Tabs>
```

### SDK language tabs

Use `<SDKTabs>` for multi-language SDK code examples. The selected language
persists across pages.

```mdx
<SDKTabs>
  <Tab value="Go">Go code here</Tab>
  <Tab value="TypeScript">TypeScript code here</Tab>
  <Tab value="Python">Python code here</Tab>
  <Tab value="Java">Java code here</Tab>
</SDKTabs>
```

### Steps

Numbered step-by-step instructions for tutorials and how-to guides.

```mdx
<Steps>
  <Step>### Install the CLI Download and install the Stigmer CLI.</Step>
  <Step>### Create an Agent Define your first Agent.</Step>
</Steps>
```

### Term tooltips

Wrap a Stigmer domain term in `<Term>` to show its definition on hover.
Definitions come from the glossary at `site/src/components/docs/glossary.ts`.

```mdx
When you create a <Term>Skill</Term>, you write its instructions.
```

### File trees

Visualize directory structures with interactive expand/collapse.

```mdx
<Files>
  <Folder name="docs" defaultOpen>
    <File name="index.mdx" />
    <File name="agents.mdx" />
    <Folder name="channels">
      <File name="index.mdx" />
      <File name="connect-slack.mdx" />
    </Folder>
  </Folder>
</Files>
```

### Accordions

Collapsible sections for FAQ-style content or optional detail.

```mdx
<Accordions>
  <Accordion title="What is an Agent?">
    A reusable definition of what an AI assistant knows and can do.
  </Accordion>
</Accordions>
```

### TypeTable

Structured property tables for API reference documentation.

```mdx
<TypeTable
  type={{
    name: { type: "string", description: "Agent name.", required: true },
    model: { type: "string", description: "LLM model.", default: "gpt-4o" },
  }}
/>
```

### Screen

A screen of the product, drawn by the visual suite. `name` is an entry in
`test/visual/src/shown.ts`; `alt` describes what the screen shows. The picture
is sized from the list, served sharp on a retina screen, and opens larger when
selected. In the markdown exports the tag becomes an image whose label is the
alt text. The build fails on a name the list does not hold or on blank alt text.

```mdx
<Screen
  name="approval"
  alt="A file edit waits for approval, with Approve and Deny"
/>
```

### Live

A part of the React kit, live: a gallery scene the visual suite draws, framed in
its docs mode. `name` is an entry in `test/visual/src/live.ts`; `alt` describes
what the demo shows. A reader can send a message, approve the command the agent
asks to run, and stop a turn; a scripted server answers, and the caption under
the frame says so. In the markdown exports the tag becomes the alt text, linked
to the demo. The build fails on a name the list does not hold or on blank alt
text. To embed a scene the list lacks, add its entry (`test/visual/README.md`,
"Live demos").

```mdx
<Live
  name="chat-popup"
  alt="AgentChat as a corner popup, open on a finished turn"
/>
```

`<ThemePlayground />` is the theming page's: the six presets, light or dark and
the corner radius on a live chat panel, with the code that gives a product that
look.

### TerminalRecording

A terminal session, played: the frames the terminal kit's `SessionView` draws
over a story, event by event. `name` is an entry in `sdk/ink/src/recordings.ts`,
whose frames the kit's test holds in `sdk/ink/src/__tests__/__recordings__/`;
`alt` describes what the session shows. It plays when scrolled into view, pauses
and replays, and shows the last frame to a reader who asked for less motion. In
the markdown exports the tag becomes the alt text and the last frame as a text
block. The build fails on a name the list does not hold or on blank alt text.

```mdx
<TerminalRecording
  name="run-approval"
  alt="The agent reads two files, asks before it runs git log, and answers"
/>
```

### SetupPrompt

The docs front page's one thing to do: the prompt that sets Stigmer up in the
reader's app through their coding agent, in a block, with a button that copies
it and one line saying where to paste it. The prompt is
`brand/coding-agent-prompt.ts`'s, and that file's test holds the setup page's,
the console's and the plugin README's copies to it, so the front page cannot say
it another way. Nothing in it moves. It takes no attributes and belongs in the
front page's `<Hero>` alone. In the markdown exports the tag becomes the prompt
as a text block, then the line.

```mdx
<SetupPrompt />
```

### Diagram

A drawing in the site's own language: the homepage's boxes, frames and lines, or
a list styled as a picture. `name` is an entry in
`site/src/components/visuals/diagrams.ts`, which holds each drawing and the text
it stands for. The drawing lays out by its own width, from a wide layout down to
the phone's, and its words are page text. In the markdown exports the tag
becomes that text, as its own paragraph. The build fails on a name the list does
not hold.

```mdx
<Diagram name="runner-queue" />
```

### ImageZoom

Click-to-zoom for an image that is not a screen of the product, such as an
exported diagram. A screen of the product is a `Screen`, never an image file.

```mdx
<ImageZoom src="/docs/<file>.png" alt="What the image shows" />
```

## Prose

- Write in **second person** ("you") when addressing the reader.
- Use **active voice**. Vale enforces this via the Google style.
- Use **contractions** (you'll, it's, don't). They make prose more approachable.
- Keep sentences short. If a sentence spans more than two lines in an
  80-character-wide editor, split it.
- Use inclusive language. Vale enforces this via the `alex` package.
- Use em dashes without surrounding spaces---like this.

## File conventions

- **Extension**: `.mdx` for all rendered documentation files.
- **Naming**: lowercase with hyphens (`agent-lifecycle.mdx`, not
  `AgentLifecycle.mdx`).
- **Front matter**: every file must have `title` and `description`.
- **Search title**: a page whose `title` is one of Stigmer's terms, where a
  developer would search in other words, may add `searchTitle`. It becomes the
  page's browser title, search result and link preview, while the heading,
  sidebar and `llms.txt` keep `title`. Give one only to a page that stands alone
  (an explanation, a reference or the quickstart, never a later step of a
  sequence), in the words people search with, kept under about 50 characters,
  since the site adds " | Stigmer" and search results cut near 60; the
  vocabulary's rules hold in it as in the body.

```yaml no-validate="docs-page frontmatter example, not resource YAML"
---
title: How to create an Agent
description: Step-by-step guide to defining and running your first Agent.
---
```

## Formatting

- Prettier autoformats on commit. Configuration is in `.prettierrc`:
  - 80-character line width
  - 2-space indentation
  - Prose wrapping at word boundaries (`proseWrap: always`)
- Use **bold** for UI elements and key concepts on first mention.
- Use `code` formatting for CLI commands, file paths, config keys, and API
  fields.
- Use tables to compare options or list parameters.
- Use Mermaid diagrams for architecture, data flows, and state machines; a
  concept page's own system picture is a `Diagram` (see "Diagrams").

## Diagrams

Fenced ` ```mermaid ` code blocks render as interactive diagrams (client-side
via Mermaid.js) in the site's dark theme. Prefer diagrams over lengthy textual
descriptions of architecture or data flow.

A concept page's picture of its own system, the one a reader returns to, is a
`Diagram`: drawn in the site's language, readable at phone width, and carried
into the markdown exports as text (the Runners page's queue, the Sessions page's
log). Every other diagram is Mermaid. A new `Diagram` is code: its drawing, its
text and its test live in `site/src/components/visuals/`.

````mdx
```mermaid
flowchart TB
    A[Submit Agent] --> B{Validate spec}
    B -->|Valid| C[Record version]
    B -->|Invalid| D[Return error]
```
````

Supported diagram types include `flowchart`, `sequenceDiagram`,
`stateDiagram-v2`, `classDiagram`, `erDiagram`, and `gantt`. See the
[Mermaid documentation](https://mermaid.js.org/) for full syntax.

## Links

- Link a docs page by its whole address: `[Agents](/docs/agents)`, never a
  relative path. A topic's own page is its folder's `index.mdx`, served at the
  folder's address (`/docs/channels`), so a relative link written there resolves
  one folder higher than its file suggests.
  `site/src/lib/__tests__/docs-links.test.ts` fails on a link to an address no
  page serves.
- Use descriptive link text. Avoid "click here" or bare URLs.
- The `check-links` Make target validates all links before CI.

## LLM-friendly output

The build pipeline generates files that let LLM agents and AI tools consume
Stigmer documentation as plain text, following the
[llms.txt standard](https://llmstxt.org).

### Generated files

| File                | Address                     | Purpose                                           |
| ------------------- | --------------------------- | ------------------------------------------------- |
| `out/llms.txt`      | `stigmer.ai/llms.txt`       | Curated index with section links and descriptions |
| `out/llms-full.txt` | `stigmer.ai/llms-full.txt`  | All documentation concatenated into one file      |
| `out/docs/**/*.md`  | `stigmer.ai/docs/{path}.md` | Per-page markdown variant of each doc page        |

### How it works

The script `site/scripts/generate-llms-txt.ts` runs automatically after
`next build`. It reads all `.mdx` files from `docs/`, strips frontmatter and
import statements, and writes cleaned markdown to `out/`. A `Screen` becomes a
markdown image of its alt text, and a `Diagram` becomes the text it stands for,
so no picture leaves a bare tag behind. Page ordering follows the `meta.json`
files. Individual CLI command pages and the contributing section are placed in
an "Optional" section in `llms.txt`.

### Commands

- `make docs-build` --- runs the full build including LLM output
- `make gen-llms` --- regenerates LLM output from an existing `out/` directory
- `cd site && yarn generate-llms` --- same as above from the site directory

### Copy as Markdown button

Every docs page includes a "Copy as Markdown" button next to the title. It
fetches the `.md` variant of the current page and copies the content to the
clipboard so users can share documentation context with AI tools.

## What not to do

- Do not add comments that narrate what the code does ("Import the module").
- Do not duplicate content. Link to the authoritative page instead.
- Do not write speculative documentation. Every statement must be grounded in
  the current implementation.
- Do not use emoji in headings or as bullet markers.
