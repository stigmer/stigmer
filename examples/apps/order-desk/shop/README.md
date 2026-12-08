# Order desk

A small shop: its customers sign in and see their orders, and the shop serves
two tools over MCP that an agent can call for them, `look_up_order` and
`refund_policy`. It has no Stigmer in it yet. It is where you start when you
want an agent in an app and have no app of your own: your coding agent wires an
agent into it the same way it would into yours.

```bash
npm install
npm run dev
```

Open http://localhost:3000 and sign in as `dana@example.com` (orders 1042
and 1043) or `sam@example.com` (order 1044).

| Path                                                 | What it is                                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [`app/page.tsx`](app/page.tsx)                       | My orders, for the signed-in customer, or the sign-in form                                                           |
| [`app/sign-in/route.ts`](app/sign-in/route.ts)       | The stand-in sign-in: `/sign-in?user=<email>`, or the form                                                           |
| [`lib/session.ts`](lib/session.ts)                   | Who is signed in (`getSession()`)                                                                                    |
| [`lib/orders.ts`](lib/orders.ts)                     | The shop's orders, in memory, each a customer's                                                                      |
| [`lib/tools.ts`](lib/tools.ts)                       | The tool server, as one handler: who may call it, and what each caller sees                                          |
| [`app/mcp/route.ts`](app/mcp/route.ts)               | `/mcp`: the tools, to a customer's own token (their orders only) or the shop's key                                   |
| [`app/host/token/route.ts`](app/host/token/route.ts) | `POST /host/token` with `{ "user": "<email>" }` answers `{ "token": "<a customer's token>" }`, good for five minutes |
| [`scripts/`](scripts/)                               | `tools-url` and `token`, below                                                                                       |

## The stand-in sign-in, plainly

The sign-in proves nothing. Anyone can sign in as any customer, and
`/host/token` hands anyone a token for any customer. That is only safe here
because every order is made up. When you copy this pattern into your own app,
replace the stand-in with your own sign-in: your app gives a token only to the
person its sign-in proved, and the tool server checks it the same way.

## Which tool server an agent calls

An agent's turns run where Stigmer runs, so the tools must be at an address
Stigmer reaches. One setting chooses it, `ORDER_DESK_TOOLS_URL`, read from the
process environment first, then `.env.local`, then `.env` (`.env.example` shows
it), else the public copy:

- `ORDER_DESK_TOOLS_URL=https://order-desk.stigmer.ai/mcp`, the default: a
  public copy of this tool server that Stigmer runs, built from this same
  `lib/tools.ts`. Every Stigmer reaches it, Stigmer Cloud and Stigmer on this
  computer alike, with nothing on your machine exposed, and the agent needs no
  computer for it. It holds no data of anyone's: its orders are these made-up
  ones. Keep it unless you have a reason to change it.
- `ORDER_DESK_TOOLS_URL=http://localhost:3000/mcp`: this shop's own copy, only
  for working offline with Stigmer on this computer. The shop must then be
  running whenever the agent runs, and the agent needs a computer
  (`computer: COMPUTER_REQUIRED`). Stigmer Cloud cannot reach your laptop.

A customer's token comes from the same server as the tools, at its
`/host/token`: tokens one copy signs, only that copy accepts. It answers
`{ "token": "…" }`, the token itself in a field named `token`, and nothing else.
When the setting points at this shop, the shop serves both itself, its tools at
`/mcp` and its tokens at `/host/token`, so the shop must be running for an agent
to reach it there.

## Trying the tools as a customer

Two scripts read the same setting:

```bash
npm run --silent tools-url
npm run --silent token -- dana@example.com | <a command that reads a token on stdin>
```

`tools-url` prints the tool server's address. `token` prints one token for that
customer, made by the stand-in sign-in and good for five minutes, for trying the
tools as that customer. Pipe it into what needs it; don't print it.

`ORDER_DESK_SIGNING_KEY` (64 hex characters, `openssl rand -hex 32`) signs this
shop's tokens. Unset, the shop signs with the sample's own fixed key, the same
in every copy, so a token outlives a restart; that gives nothing away here,
since anyone can get a token anyway. Set your own when you copy this pattern.
`ORDER_DESK_TOKEN`, unset by default, is the shop's own key: a caller sending it
sees every order.
