---
name: stigmer-setup
description: Sets up Stigmer for the project in front of you and keeps working with it. Stigmer runs AI agents for the users of the person's own app, calling the app's own tools. Use when the person asks to set up Stigmer, to add an AI agent for their app's users, to put an agent's chat in their app, or to make, run, change or read Stigmer agents.
---

# Set up Stigmer for this project

Stigmer runs AI agents for the people who use this app, and those agents call
the app's own tools: an agent answers "which invoices are overdue?" by calling
the app's `list_invoices`. You will take the person from nothing to an agent in
their own app that has called one of their app's tools, in this order. Each
step ends with something they can see; tell them what it is in one line.

Stigmer is in Beta. Say so once, at step 1, in these words, with the page:
"Stigmer is in Beta: things may change, and your work is kept. Tell us what
breaks." (https://stigmer.ai/docs/beta)

0. The command line and the plugin
1. Where it runs, and signing in
2. Read their app
3. An agent for their product
4. Into their app
5. Their tools, by the simplest route
6. The model key
7. Prove it
8. Bring others in

Some steps hand off to another of Stigmer's skills. Print it with
`stigmer coding-agent <skill>` (`integrate`, `build`, `run`, `operate`, or
`stigmer` for questions about Stigmer itself), follow it for that step, then
come back here. It comes with the command line you installed, so it names only
commands that version has.

## Rules for every step

- Use the person's own words for their product; call the people who use it
  "users".
- Ask before writing anything outside the repository, and inside it outside
  `stigmer/`, `.gitignore`, the stack's env file and the files step 4 and step
  5 hand over.
- Never print, echo or ask for a key, and never put one on a command line. A
  key travels only through stdin or a file the CLI writes itself. A token is
  the same: when you check a route that hands one out (the token route, a
  tool-token route), read its status code alone
  (`curl -s -o /dev/null -w '%{http_code}' …`), never its body. Once the env
  file holds a key, never open, read or print it, with any tool: add a line
  with `echo 'NAME=value' >> <file>`, and check one with
  `grep -c '^NAME=' <file>`, which prints a count, never a value.
- Never make a second service account or overwrite an existing agent without
  asking.
- Ask nothing the code answers. Read first; ask only what is the person's to
  choose.
- When a command fails, stop and say what failed in plain words, with the one
  next thing to do. The CLI's own message usually says it; quote it. When the
  server named a place to ask for help (a `Stuck? …` line), pass that line on
  too, so the person knows where to ask.
- Commands that wait on the person (`stigmer auth login`,
  `stigmer connect agent`) can take minutes. Run them in the background where
  your tool allows it, or with the longest timeout it allows, and tell the
  person what will open.

## 0. The command line and the plugin

Run `stigmer version`. If it is missing, ask the person, then install it with
`npm install -g @stigmer/cli@latest` (or `brew install stigmer/tap/stigmer` on
a Mac with Homebrew).

If it is there, compare it with `npm view @stigmer/cli version`, the newest
release. When the installed one is older, say so in one line and update it
before anything else, for however it was installed:
`brew upgrade stigmer/tap/stigmer` or `npm install -g @stigmer/cli@latest`. An
older command line prints an older version of this guide.

When npm warns that the Node.js version is unsupported (`EBADENGINE`), tell the
person the command line needs Node.js 22 (22.19 or newer) or Node.js 24 or
newer, and go on: the update still installs.

Then the plugin, whether or not the command line was already there. Read the
version installed in the tool you are in:

- Claude Code: `claude plugin list --json`, the `version` of the entry whose
  `id` is `stigmer@stigmer`.
- Codex: `codex plugin list --json`, the `version` of the `installed` entry
  whose `pluginId` is `stigmer@stigmer`.
- Cursor: the `version` in
  `~/.cursor/plugins/local/stigmer/.cursor-plugin/plugin.json`.

The plugin carries the command line's version, so compare it with the same
`npm view @stigmer/cli version`.

When it is older, say so in one line ("Stigmer's plugin here is 0.4.2; the
newest is 0.4.3. Updating it.") and update it with the lines for the tool you
are in. This update is this step's own, like the command line's: the person
chose the plugin when they installed it, so don't ask first.

- Claude Code: `claude plugin marketplace update stigmer`, then
  `claude plugin update stigmer@stigmer`
- Codex: `codex plugin marketplace upgrade stigmer`
- Cursor: `git -C ~/.cursor/plugins/local/stigmer pull --ff-only`, then tell
  the person to run Reload Window

Then read its version again. When it is still older, say in one line that the
plugin's update follows a release within a few hours, and that the same lines
bring it then, and go on. When the plugin is as new as the release, or newer,
say nothing about it and go on.

When there is no plugin, or the read fails, it isn't here. This is your first
question to the person: ask it now, before step 1, and wait for their answer.
Ask once, in one line: "Stigmer has a plugin for your coding agent, so it
can help with Stigmer next time too. It goes in your own settings for this
tool, not this repository. Install it?" On a yes, run the line for the tool you
are in:

- Claude Code: `claude plugin install stigmer --marketplace stigmer/coding-agent-plugin`.
  Claude Code may then ask whether to turn the plugin on. Tell the person
  first, in one line: "Claude Code may now ask whether to turn the plugin on.
  Either answer is fine: this setup doesn't need it in this session."
- Codex: `codex plugin marketplace add stigmer/coding-agent-plugin`, then
  `codex plugin add stigmer@stigmer`
- Cursor: `git clone https://github.com/stigmer/coding-agent-plugin ~/.cursor/plugins/local/stigmer`,
  then Reload Window

If the install or the update fails (no network here, or the tool refuses), say
so in one line and go on: nothing below needs it. Keep following this guide in
this session either way; a plugin installed or updated now serves your tool
from its next session.

## 1. Where it runs, and signing in

If the prompt named a Stigmer address, use it: `https://api.stigmer.ai` is
Stigmer Cloud; `localhost:7234` is `stigmer up`; any other, another `localhost`
port included, is a server at its own address. Otherwise ask: Stigmer Cloud,
their own Stigmer server (its address), or `stigmer up` on this computer.

Later steps send the person to pages of Stigmer's console, written here as
`<console>`. Its address is the console the prompt named ("its console is
…"); otherwise `https://app.stigmer.ai` on Stigmer Cloud,
`http://localhost:7234` on `stigmer up`, and the server's own address for a
server at its own address.

- **Stigmer Cloud**: `stigmer config backend set cloud`.
- **A server at its own address**: `stigmer config backend add <name> --endpoint <host:port>`
  (port 443 for https), then `stigmer config backend use <name>`.
- **`stigmer up` on this computer**: run `stigmer up` (it starts Stigmer
  locally, with a console at http://localhost:7234). Nothing to sign in to:
  skip to choosing the organization below.

Then sign in: `stigmer auth login`. It prints an address and opens the browser;
the person signs in there. Where no browser can open (an SSH session, a remote
sandbox), run `stigmer auth login --device` and tell the person to open the
address it prints and enter the code. `stigmer auth whoami` says who they are
and which organization the CLI uses, and ends with a `Stuck? …` line when the
server names a place to ask for help: keep it for when something fails. If it
says none is set and they belong to several, ask which and run
`stigmer config context set --org <slug>`.

Then learn which provider the person's model key is from, because step 3 writes
an agent that key can run. Run `stigmer provider-key list` and take the first
of these that fits:

- **A provider is ready** ("connected", "through …" a parent organization, or
  "set on this machine"): say nothing about the key, and remember the provider.
  When several are ready, use Anthropic if it is one of them.
- **It reads "not known"** (the runners bring their own keys): say nothing about
  the key.
- **Exactly one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `GEMINI_API_KEY`
  is set in your environment**: use its provider, and say so in one line. Look
  with `printenv GEMINI_API_KEY > /dev/null && echo set`, and the same for the
  other two: it never prints the key.
- **Otherwise ask**, in one line: "Which do you have an API key with: Anthropic,
  OpenAI or Google (Gemini)? A Claude or ChatGPT subscription isn't an API key.
  With none, Google has a free one for trying things out
  (https://aistudio.google.com/api-keys): it has a daily limit, and Google may
  use what you send, so no customers' data."

When you had to ask, also tell the person once where the key will go, so
nothing later surprises them, in one line: "You'll paste your model key once, at
the end, in a page I open, never here." On `stigmer up` the key goes in a
terminal window of their own instead: "You'll enter your model key once, at the
end, in a terminal window of your own, never here."

## 2. Read their app

Read the repository before asking anything: the README, the routes and pages,
the data models, the nouns the code uses. Find three things, and tell the
person what you found in three lines:

- **The stack**: Next.js, or a Node, Python, Go or Java backend with a React
  page.
- **How their users sign in**: the auth library or provider (Auth0, Clerk,
  NextAuth, Okta, their own sessions) and where the backend checks who is
  signed in.
- **The tools it already has** that an agent could call for a user: an MCP
  server (its address and how it checks who calls it), API routes that read or
  change the user's data, or actions only the page can do (open a screen, fill
  a form).

**With no app** (an empty folder, or a repository with no product in it), use
the sample product, a small shop with its own sign-in and its own tool server.
Say so in one line and fetch it, without waiting for a yes: an empty folder has
nothing to overwrite. `stigmer example get order-desk` writes the shop into the
current folder and prints how to start it. Its tools are at the address
`npm run --silent tools-url` prints there (Stigmer's public copy, unless its
settings name another): use exactly that address. Then read it as above: it is
their app for the rest of this guide. A model key is never a reason to stop before
step 7; step 6 says when it is needed.

## 3. An agent for their product

Propose one agent from what the app does, for its users: a short name for its
job (`invoice-checker`, not `my-agent`), what it does in one line, and which of
the app's tools it calls ("it calls your `list_invoices` to answer questions
about a customer's invoices"). Run `stigmer example list` and suggest an
example only when one fits better than an agent of their own, saying why in
one line.

The person chooses. Write the manifest into `stigmer/<slug>.yaml`, in this
shape, and show it to them:

```yaml
apiVersion: agentic.stigmer.ai/v1
kind: Agent
metadata:
  name: <slug>
spec:
  description: <one line>
  instructions: |
    <who it serves, which of the app's tools it calls for what, and what it answers>
```

When the key from step 1 is OpenAI's or Google's, add these lines under `spec:`
as well. An agent that names no model runs on Claude, which that key can't run,
and a model named without its `harness` is refused:

```yaml
  harness: HARNESS_STIGMER
  run_config:
    model_name: <model>
```

- **Google**: `gemini-3.5-flash-lite`, which a free key runs too. Tell the person
  in one line that `gemini-4-hydrogen` is stronger, on a paid key.
- **OpenAI**: `gpt-4o`.

For Anthropic, or when the keys are "not known", add nothing.

For an example, `stigmer example get <id>` writes its manifest into
`stigmer/<id>/` instead; the same lines go under its `spec:`. Make the agent
with `stigmer apply -f <the manifest>`. Their agent is now a file in their repository they can review and commit. If an agent
with that slug already exists, ask before applying over it.

## 4. Into their app

1. **When step 1 signed the person in** (Stigmer Cloud, or their own server at
   any address, `localhost` included), the app's backend signs its users in to
   Stigmer with an admin service account's key:
   - `stigmer service-account list`. If an admin account for the app exists
     (`app-backend`), use it; never make a second without asking. Otherwise
     `stigmer service-account create app-backend --role admin`.
   - Pick the stack's env file (`.env.local` for Next.js, `.env` otherwise) and
     check it is git-ignored (`git check-ignore <file>`); add it to
     `.gitignore` if not. Then
     `stigmer apikey create --service-account app-backend --name <the app's name> --save-to-env <that file>`.
     The CLI writes `STIGMER_API_KEY` into the file and prints only where it
     went.
   - `stigmer embedding set --create-accounts-on-sign-in on --sign-in-role member`,
     so a user's Stigmer account is made the first time the app signs them in.
2. `stigmer app-handover --stack <nextjs|node|python|go|java> --agent <slug> --write .`
   writes the token route and the chat component, and says what to install.
   The handover asks the server which chat it needs. When it wrote a token
   route, the server signs people in: keep the route, and make the key as in
   item 1 if you have not. Never rewrite the chat to send no token.
3. Fit them into the app: in the route, replace `currentUser` with the app's own
   session read (step 2 found where it is). Return only a user the backend has
   verified: a session it looked up, or a token whose signature and expiry it
   checked. Never return an ID from a cookie or token it hasn't checked: anyone
   could put another person's ID there and act as them. When the route's own
   server can't check it, send the user's token to their backend that can, and
   use the user it answers with. When nothing in the app checks (a demo sign-in,
   as in the sample shop), use its session read as it is, and tell the person in
   one line that anyone can act as anyone in the chat until their sign-in
   checks. Then put `<StigmerAgentChat />` on the
   page where their users would use the agent, in the space their layout leaves
   for the page, in a box with a height; under a top bar that is not the whole
   window's height. Install what the handover
   said. The handover writes `colorMode="light"`: when the app has a dark
   theme (step 2 read it), set it to the app's own mode, or to `"system"` when
   the app itself follows the computer's setting.

   If the handover wrote a token cache, call `tokens.invalidate()` when the
   user signs out. Keep the app's sign-out form, action and method. In
   order-desk, move that form into a client component and add
   `onSubmit={() => tokens.invalidate()}` using the chat's own cache. Pass
   the email from the server page. Let the form submit normally. Don't add
   a second form or put a form inside a paragraph.
4. **On `stigmer up`**, which has nothing to sign in to, the handover is the
   development chat alone, with no token. Say that going live means
   running the agent on Stigmer Cloud or a server that signs people in, and
   running this step again there.

## 5. Their tools, by the simplest route

Connect the tools step 2 found, each by the first route that fits it. The
integrate skill (`stigmer coding-agent integrate`, "Their tools, by the
simplest route") says how to wire each one:

- **A tool server that accepts their users' own tokens**: the agent calls it as
  the signed-in user, with no second sign-in (`toolTokens` on the chat). It
  goes in the agent's own `mcp_servers`: with the token's slot when it has no
  sign-in of its own, by its address alone when it also has one.
- **A tool server with its own sign-in**: the chat offers Sign in.
- **Actions only the page can do**: tools the page answers (`customTools`).
- **A server that takes no per-user token**: a key of the app's own, in the
  embedding settings' vaults.

Then list the tools the agent will see, as the person, with
`stigmer connect agent <slug>` (add `--server <name>` when it has several). It
signs them in where the server asks for a sign-in; a server that takes their
users' tokens needs the person's own login first, saved as step 7 says (2). When
the manifest has a `tools` list, it is the whole list the agent may use: add
the ones it should call (`mcp__<server>__<tool>`), keeping every other tool it
needs. Apply it again.

Where the tool server is decides who can reach it. A server on the internet is
reached from anywhere. A server on this computer or a private network
(`localhost`, `127.0.0.1`, a `10.x` or `192.168.x` address) is reached only by
an agent with a computer, and only by runners on that same network: set
`computer: COMPUTER_REQUIRED` under `spec:` in the manifest, and say in one line
that the agent now has a computer to run in, which counts as agent time on
Stigmer Cloud, and costs nothing extra on `stigmer up` or their own server.
Stigmer Cloud's runners never reach the person's own computer: on Cloud such a
server needs a public address (its deployment, or a quick tunnel started only
with their yes), or the page's own actions go through `customTools`. Say this
before wiring a local address.

## 6. The model key

The agent needs a model key just before its first run, and this is the only
step that asks for it. Run `stigmer provider-key list`. When the provider the
agent runs on is ready (step 3's; Anthropic when the manifest names no model),
or it reads "not known" (the runners, below), say nothing about the key and go
on to step 7. Ready is "connected", or "through …" a parent organization, on
Stigmer Cloud, and "set on this machine" on `stigmer up`. When only another
provider is ready, don't ask for a key: make the agent's model match that
provider, as at the end of this step, and go on.

Below, `<provider>` is `anthropic`, `openai` or `google`, and `<VARIABLE>` its
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`.

If `<VARIABLE>` is set in your environment, pipe it to the CLI:
`printenv <VARIABLE> | stigmer provider-key set <provider> --key-stdin`. On
`stigmer up` nothing is saved for OpenAI or Google: run `stigmer down`, then
`stigmer up`, from here, and the runner takes the key from your environment. For
Anthropic there, run
`printenv ANTHROPIC_API_KEY | stigmer setup --api-key-stdin` first.

Otherwise the person enters the key themselves, where you never see it. Never
ask them for it, and never suggest typing it, or a command that asks for it,
into this chat: what is typed here lands in your transcript. Ask the command
line where the key goes: `stigmer provider-key set <provider> < /dev/null`.
With nothing to read it asks for nothing and sends nothing, and says where:

- **The console**: it names the page, as `Add it in the console: …/models` or
  as the console's Models & providers page, which is `<console>/models`. Give
  the person two ways in one line: run `stigmer provider-key set <provider>` in
  a terminal window of their own, outside this coding agent, where it asks for
  the key at a hidden prompt; or paste it on that page, which you can open for
  them with the system's opener (`open` on a Mac, `xdg-open` on Linux, `start`
  on Windows).
- **`stigmer up`**: it names `stigmer setup` for Anthropic, and the shell you
  start Stigmer from for OpenAI and Google. Ask the person to do this in a
  terminal window of their own, outside this coding agent:
  - **Anthropic**: run `stigmer setup`, which asks for the key at a hidden
    prompt.
  - **OpenAI or Google**: start Stigmer again with the key. Give them these two
    lines (`OPENAI_API_KEY` in both places for OpenAI):
    `read -rs GEMINI_API_KEY && export GEMINI_API_KEY`, then
    `stigmer down && stigmer up`. The first waits for them to paste the key and
    press Enter, and shows nothing, so the key stays out of their shell's
    history. Then `stigmer up` says it found the key and asks for an Anthropic
    one: they press Enter to go on without it. Tell them the key lasts until
    Stigmer is next stopped, and that they start it the same way then.
- **The runners**: it says "This server's runners use the keys whoever runs them gives them".
  The server keeps no keys. Say so, and who runs them. When
  `stigmer provider-key list` reads "not known", the server cannot see its
  runners' keys: that is not a missing key. Go on to step 7 without asking the
  person for one; its run shows whether a runner has one.

For the console and `stigmer up`, ask once, in one line, after opening the
page or naming the terminal: "Everything's in place. One step left so it can
answer: add your model key (page opened). Say "done" and I'll test it, or
"skip" to finish now." On `stigmer up`, name the terminal's commands in place of
the page.

- **"done"**: on `stigmer up`, the runner takes a key only when it starts. For a
  key `stigmer setup` saved, first run `stigmer down` and `stigmer up`. For an
  OpenAI or Google key the person has already restarted it: don't run
  `stigmer down` or `stigmer up` again from here, which would drop the key. Then
  run `stigmer provider-key list`, and go on to step 7 when the provider is
  ready.
- **"skip"**: leave out step 7: nothing in it can answer without a key.
  Say in one line what is left: "Done for now. Left: add the key, then run
  `stigmer run <slug> -m "<the request step 7 would send>"`. Until then your
  app's chat says it isn't set up yet." Then go to step 8.

When the provider that is ready is not the one the manifest was written for,
change the manifest's model to match, as step 3 says (for Anthropic, take the
lines out), and apply it again before step 7.

The key is checked with the provider. A key it rejects: quote the words the
person saw, and send them back to the same place.

## 7. Prove it

You prove the agent called one of their tools by reading the call in the run's
own events, never from the model's words. You run it as the person, the
developer: you cannot sign in to their app as one of its users, and a user's
conversation is private to that user.

1. **The app's tools running**: when the app serves its own tool server (its
   address is the app's own), start the app now, in the background, so the
   run can reach it (Next.js 16.4 stops `next dev` when it sees a coding agent
   and asks for an upgrade; never upgrade on that, ask the person to start it
   in a terminal of their own).
2. **The person's own login at the tool**, by its route from step 5:
   - **A server with its own sign-in**: run `stigmer connect agent <slug>` in
     the background. It opens their browser at the server's sign-in; they allow
     it there, and it lists the tools once the login is saved.
   - **A server that takes their users' tokens**, in this order:
     - When it also offers its own sign-in and is on the agent by its address
       alone, run `stigmer connect agent <slug>` in the background, as above.
     - When it also offers its own sign-in but you wrote it another way (with
       the token's slot, or in a plugin), write it into the agent's own
       `mcp_servers` by its address alone, apply again, then run
       `stigmer connect agent <slug>`. Never ask the person for a token while
       the server's own sign-in can prove it. When it was in a plugin, the same
       edit takes the plugin off the agent's `plugins` and names its tools in
       `tools` as `mcp__<server>__<tool>`; tell the person in one line that the
       plugin can go with `stigmer delete plugin <name>`, and leave that to
       them.
     - When the app has its own command that prints a user's token for trying
       its tools (its README says so), pipe it straight in, never showing it:
       `<that command> | stigmer vault set-connection <the server's URL> --mine`.
     - Otherwise the person saves a token their app gives them while signed in
       (for example from the `/api/tool-token` route step 5 added): they run
       `stigmer vault set-connection <the server's URL> --mine` in a terminal
       window of their own and paste it at its hidden prompt.
   - **A key of the app's own**: nothing to do; the run below names that vault
     with `--vault <vault>`.
   - **Page actions only**: there is no terminal proof, because a run from here
     declares no page tools. Say so plainly, skip to 4, and say the person's
     message in the app is the proof.
3. **The model key, then one run that only their tool can answer**, as this
   one command line, the key's check first even if you ran it before:
   `stigmer provider-key list; stigmer run <slug> -o ndjson -m "<a request about data only the tool has>"`.
   When the list shows no provider ready, the run is refused for its key:
   do what step 6 says, then run the line again. Never add `--workspace`: the run then runs where the app's users' runs run,
   and meets the same reach. Read its events: an `agent.mcp_tool_use` event
   whose `mcp_server_name` is their server and `name` is the tool, then the
   `agent.mcp_tool_result` whose `mcp_tool_use_id` is that event's `id`, its
   text, and `is_error`. Tell the person in one line which tool was called and
   what it answered ("it called your `list_invoices` and got back 3
   invoices"). No such event means the agent did not call the tool: say what
   the run did instead, quote its failure if it failed, and fix the manifest's
   instructions or `tools`, or the login, before trying again.
4. **Hand them the app**: start it if it is not running yet, give them the
   page's address and one message to send as one of their users, and say what
   they will see: the agent calling the same tool, as that user.

## 8. Bring others in

The last step is the person's, in the console: send them to
`<console>/settings/bring-others-in` (`<console>` is from step 1). There
they name their organization (Stigmer Cloud named it from their email), then
copy an invite link for their team and send it in their own chat or email. The
team sees the same agent, its runs and the files it made. On `stigmer up`,
nobody else can reach Stigmer, so say that bringing others in needs Stigmer
Cloud or a server that signs people in.

## After setup

The same tools keep working: change the agent with its manifest and
`stigmer apply`, run it with `stigmer run`, and read runs with
`stigmer list runs --agent <agent>` and `stigmer get session <id>`. To make the
agent better (sharper instructions, a ready-made skill, an evaluation of its
answers), follow the build skill: `stigmer coding-agent build`.
