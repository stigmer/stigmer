# Agent guide: docs

The documentation content: hand-authored MDX pages, the generated reference
sets, the page inventory, and the two documents every page is written against.
The site that renders it lives in `site/`. This guide is an index; `STYLE.md`
and `vocabulary.md` are the truth.

## Read in this order

- `STYLE.md`: headings, code blocks and their contract validation, the page
  classification contract, every MDX component, prose, diagrams, links, and the
  LLM-friendly exports.
- `vocabulary.md`: what Stigmer is and who it is for, every term, the five
  writing contexts and their registers, the inconsistency register. The single
  source of truth for terminology.
- `CONTRIBUTING.md`: adding a page, `meta.json` ordering, the Make targets and
  pre-commit hooks.
- `_inventory/classification.yaml`: the entry every hand-authored page has.

## Laws

- Every hand-authored page has an entry in `_inventory/classification.yaml` with
  one Diátaxis type, a fate, a medium and a `why` when the medium is not `none`.
  Add, move or delete a page and change its entry in the same commit. Generated
  sets are covered by cohort rules.
- One Diátaxis type per page, never mixed. An explanation growing inside a
  how-to moves to its own page and is linked.
- Choose the medium by the rule in `STYLE.md`, in order, first yes wins; prose
  and code are the substrate, not a medium. Getting-started journeys and console
  procedures are screenshot journeys; an animated tour is for a flow whose
  timing is the lesson.
- A page shows the product only as the test suites draw it, never captured or
  built by hand (`STYLE.md`, "Classify every page"): a screen as `<Screen>` from
  `test/visual/src/shown.ts` (its values in `test/visual/src/docs-examples.ts`),
  the kit working as `<Live>` from `test/visual/src/live.ts`, a terminal session
  as `<TerminalRecording>` from `sdk/ink/src/recordings.ts`, terminal output as
  a text fence held to its golden (`output=`, `STYLE.md`, "Output is held to
  what Stigmer prints"). A `still` or `screenshot-journey` page carries at least
  one `<Screen>` and other pages none (`make check-docs-inventory`).
- Every visual carries prose that stands alone: the markdown exports and the
  Copy-as-Markdown button see no image or demo, so the lead-in and the alt text
  carry the information, and the exports carry each visual's text in its place.
- Every YAML block is contract-validated (`make check-docs-yaml`), and every
  TypeScript, Go, Python and Java block compiles against its SDK or says why not
  (`make check-docs-snippets`; `STYLE.md`, "Code examples compile").
- Match the register to the context from `vocabulary.md`; when unsure, write for
  the least technical reader in the audience. Use Stigmer's terms as proper
  nouns and never a synonym.
- In a sequence of pages, each page opens on what the previous one achieved and
  closes on a gap the reader can feel, not a navigational "continue".
- Generated pages under `sdk/` and `cli/commands/` are never hand-edited; fix
  the proto comment, the TSDoc or the generator and re-run `make codegen`.
- A version literal has one owner: a copied pin is `make release-pins`', the
  Managed Agents claim's `scripts/managed-agents-claim.test.mjs`'; a fact true
  at the current release names its issue, not a release; a shipped change's
  version ("before 3.16.0") is history.

## Skills

- `.agents/skills/docs-writing/SKILL.md`: the doctrine behind the laws above:
  registers, the two medium doctrines, alt text, tutorial sequences, overview
  files, refusals. Load it before writing a page.

## Verify

The root map's rows. `make build-site` is the only step that compiles the MDX: a
page can pass every other gate and fail there, so it runs on every docs change.
`make lint-docs` and `make build-site` need Vale (`vale sync` once in a fresh
checkout); the build may rewrite `site/yarn.lock`'s `file:` hashes, which are
reverted unless the lockfile is the change.
