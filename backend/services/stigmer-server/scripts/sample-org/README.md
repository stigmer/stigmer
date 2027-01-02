# The sample organization

A development tool. It fills a running Stigmer with a fictional company, Acme,
as the agent screens' design tells it, so every drawn state can be opened on a
real server beside its drawing: the ledger reviewer with its eight versions
saved by different people, its eval cases and test runs, the answers that need a
look, a month of graded conversations, its chat link, Slack and routines. Then
it prints a checklist: for every state, where to open it, as whom, and the
numbers it must show, each read back from the server.

It needs a Stigmer that signs people in and holds several organizations. The
whole story needs the cloud edition: invitations, organization provider keys and
per-resource grants (Grace saving a version of the agent Ada made) are the
cloud's. This library composed with no edition unit and a sign-in issuer holds
the structure too, where the seeder gives roles directly and leaves the keys
out, but there only an agent's maker or an admin may save its versions, which is
how its own test arranges the people (`__tests__/structure.composed.test.ts`).
The shipped open-source server holds one organization and refuses the second.

## The four organizations

| Slug       | What it shows                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acme`     | The story as drawn: the agents list, the ledger reviewer (Versions, Where it runs, and Quality's "a version went worse"), the variance reporter, the library (chart-of-accounts whole, below). |
| `acme-lab` | One agent per other Quality state that needs its own history, named for the state ("Ledger reviewer, judge has no key"), so its list reads as a table of contents.                             |
| `globex`   | Acme's child organization, which the ledger reviewer is shared with, and its own agent that uses it.                                                                                           |
| `acme-new` | No agents: the empty list, and the first agent made live.                                                                                                                                      |

chart-of-accounts is the skills' design drawn whole (`record/skills.ts`): three
versions, the second and third each saying what changed and pushed from the
finance team's repository (Version 3 by Grace, tagged stable), with the drawn
package (the rules, `references/accounts.csv`, worked codings and, from Version
3, `scripts/lookup_account.py`); and three agents naming it, each its own way:
the ledger reviewer follows the newest, Support triage the tag stable, and
Month-end close holds Version 1. Support triage and Month-end close name it in a
version after their first, so a stack seeded before has the same history as a
new one. The checklist reads each of these back.

Every organization is made with the label `sample-org: "true"`; the store phase
refuses any organization without it, or with another slug.

## What it writes, and through what

1. **The API** (`structure.ts`, `api.ts`): the organizations, members and roles,
   provider keys, the library (skills, plugins, environments, a vault), every
   agent and each of its versions applied by the person who saved it, tags,
   visibility, channels and routines, each agent's judge settings and eval
   cases. Each person signs in with their own token, so every row is made by the
   person the record says made it.
2. **Live acts** (`looks.ts`, `evals.ts`): every answer that needs a look is a
   real conversation, and every eval run is run for real, because each of those
   rows carries its own permission record on the cloud. With `--fixtures`, every
   model call is scripted first (`fixtures.ts`), each answer queued with the
   request it answers, so tool calls, checks, judge verdicts and eval results
   come out as the record says. Without it, whatever model the stack has
   answers, and the checklist shows what really happened.
3. **The store** (`store.ts`, `history.ts`), with `--database`: refuses unless
   the database's schema version is this source's chain head. It moves every
   agent's versions, place, conversation and eval run to its record day; writes
   the history that is only counted (past weeks of runs and grades, "thousands",
   "too many to count"), each with no session, so no permission-checked list
   offers it and the quality report counts it; and sets each judge's stored
   month.

The record's clock (2026-07-20 11:00 UTC) lands on `--now` (default: now),
shifted in whole days, so "3 days ago" and the 30-day window read as drawn.
Weekdays move with the shift.

Every step finds what an earlier run made: a second `seed` adds nothing, and
`redate` is a seed that only moves the dates. If the database connection drops
during the store phase, the seeder stops with one line that says what it was
writing and how far it got; run the same command again to finish.

## Running it

```bash
make sample-org SAMPLE_ORG_ARGS="seed --people <file> --database <url> [--fixtures <control url>] [--now <iso>]"
make sample-org SAMPLE_ORG_ARGS="redate --people <file> --database <url> [--now <iso>]"
make sample-org SAMPLE_ORG_ARGS="check --people <file>"
```

`--database-file <file>` reads the database URL from a file readable by its
owner only (the seeder refuses it otherwise), in place of `--database`, so a
shared stack's password never sits in a process's arguments. `--api <url>`
overrides the people file's API address; `--scene <agent slug>` makes only that
scene's missing conversations and eval runs, for a retake; every other scene's
are still found, so the store phase dates them all.

### On a stack with a real model

Without `--fixtures`, a real model answers every conversation, try and judge,
and each costs money. Two flags bound that on a shared stack (`mode.ts`):

- `--model <catalog id>` puts every version, eval run and judge on one catalog
  model, `claude-haiku-4.5` for example, instead of the record's Claude Sonnet,
  Claude Opus and GPT. A version drawn on another model than its agent's first
  ends its instructions with that model's name, so it stays a version of its
  own. The judge of "judge has no key" keeps its OpenAI model, since Acme Lab
  holds no OpenAI key and that missing key is the state drawn; so an OpenAI key
  is no longer needed, and the people file's `openai` may be left out. It is
  refused with `--fixtures`: the scripted model answers as the record says,
  whatever model a run names.
- `--hold-routines` makes every routine held, the drawn ones that are on
  included, so nothing fires on the sample's key after the seed.

Without the scripted model the seeder waits longer for each act: fifteen minutes
for a conversation and its grade, two hours for an eval run. Pass `check` the
same flags: it lists what they change among the ways the stack differs from the
drawing.

```bash
make sample-org SAMPLE_ORG_ARGS="seed --people <file> --database-file <file> --model claude-haiku-4.5 --hold-routines"
make sample-org SAMPLE_ORG_ARGS="check --people <file> --model claude-haiku-4.5 --hold-routines"
```

The people file is JSON, readable by its owner only (the seeder refuses it
otherwise), and never committed:

```json
{
  "api": "http://127.0.0.1:21020",
  "fixtures": "http://127.0.0.1:51297",
  "providerKeys": { "anthropic": "…", "openai": "…" },
  "people": {
    "ada": { "email": "…", "token": "…" },
    "grace": { "email": "…", "token": "…" }
  }
}
```

It holds a token for every person in `record/agents.ts` `PEOPLE`. A stack that
makes this file for its own people does so outside this repository.

## The checklist

`check` first completes the structure with the same apply `seed` runs (on a
seeded stack it finds everything and writes nothing; on a bare one it makes the
organizations and agents, but no conversation or eval run), then prints, per
scene: its versions, its quality report for the drawn window (runs, runs with a
problem, runs with no answer, each check, the judge, thumbs), the answers that
need a look, its eval runs and where it runs, each as `ok` or `DIFF` with both
numbers; then each organization's agent count, the states walked live from a
state at rest or as their gallery picture, and every way the stack differs from
the drawing (`scenes.ts`, `STACK_DIFFERENCES` and each scene's `differs`). It
exits non-zero when any line differs.

## Tests

`__tests__/` holds the record's sums against the design's own
(`__fixtures__/page-sums.json`, read once from the approved design), the
expected report for every Quality state, the archives as the server's readers
read them, the scripted eval tries, and the store phase against Postgres
(`TEST_DATABASE_URL`). They run in the package's suite.
