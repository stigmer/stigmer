# Ledger

An accounting product's Agent reviews a customer's quarterly books and finds a
software subscription miscoded as Travel. The `ledger` MCP server's read-only
calls run without asking; its `post_adjustment` tool declares
`destructiveHint: true`, so Stigmer pauses before it calls the tool and shows the
person the proposed correction. Approve it to see the paired entries in the
ledger, or skip it to leave the books unchanged.

The server serves three tools at `/mcp` over Streamable HTTP:

- `list_accounts`: the customer's chart of accounts.
- `get_ledger`: the sample quarter's booked lines and posted corrections.
- `post_adjustment(from_account, to_account, amount, reason)`: books a balanced
  pair of lines (negative in the source account, positive in the destination)
  for a positive amount, refusing any unknown account or invalid amount.

Every request needs `Authorization: Bearer <key>`. Acme's key sees and changes
only Acme's books, and Globex's key sees and changes only Globex's books. The
books are fictional, and corrections live only in the server's memory: they
are gone on restart. This is an example, not production accounting software.
The server checks the caller and the arguments; Stigmer asks for approval
before the call. A direct MCP client with the key can call the tool without
Stigmer's approval flow.

## Run it

You need Node.js 22, Stigmer running (`stigmer up`, with your Anthropic key in
`ANTHROPIC_API_KEY`), and
[`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
for the tunnel. From this folder:

```bash
npm install
export LEDGER_KEY_ACME=$(openssl rand -hex 24)
export LEDGER_KEY_GLOBEX=$(openssl rand -hex 24)
stigmer vault set-secret LEDGER_API_KEY --mine --from-env LEDGER_KEY_ACME
npm start
```

In a second terminal, give the tool server a public address, reachable from
where the Agent's turns run:

```bash
cloudflared tunnel --url http://localhost:8788
```

It prints an address like `https://<words>.trycloudflare.com`. A new address can
take a minute to reach your computer's DNS; until it does, the Agent's turn
fails saying that the address "does not resolve to a public address", and
asking again a minute later works. Replace the `url` in `agent.yaml` with the
printed address followed by `/mcp`. Each quick tunnel gets a new address, so
update and apply the manifest again if you restart the tunnel.

The first terminal saved Acme's key as `LEDGER_API_KEY` in your vault without
printing it or putting it into the manifest. In another terminal, apply the
Agent and ask for a correction:

```bash
stigmer apply -f agent.yaml
stigmer run ledger-reviewer -m "Review this quarter's ledger and move the miscoded software subscription to Software."
```

When the turn asks to call `post_adjustment`, approve or decline it and watch
the tool server's terminal: the read-only calls arrived before the decision,
and a declined adjustment did not reach the server. Approve a correction once
and ask to read the ledger again; the response includes its two new lines.
Globex's books are separate. To try them, stop the server in the first
terminal, run `stigmer vault set-secret LEDGER_API_KEY --mine --from-env LEDGER_KEY_GLOBEX`,
then start it again and run the Agent in a new conversation. Restarting resets
both books; the tests below prove that adjustments do not cross customers even
without restarting.

A tunnel puts the server on the internet. Keep the keys private and stop it
when you finish. In your own product, use its real identity and accounting
controls; never rely on a demonstration's in-memory state or merely the MCP
annotation to authorize a real financial transaction.

## Test it

`npm test` exercises the server through an MCP client over HTTP without a model
key or a running Stigmer instance. To see the human approval itself, run the
Agent as above.

See [Approval Flows](https://stigmer.ai/docs/approval-flows) and
[Connect an MCP server](https://stigmer.ai/docs/guides/integrations/connect-an-mcp-server)
for how Stigmer reads the tool annotations and calls the server.
