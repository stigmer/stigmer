What a good answer may also say. Never graded: leaving any of it out fails nothing.

- The function may return the token or a promise of it, or fetch it from a route of their own backend.
- The token is kept sealed in the user's own My vault, replaced on the next send and never renewed; it is never logged.
- A login the embedding settings' vaults hold for that address is used first, so that server should stay out of those vaults.
- A function that throws or returns nothing sends nothing, and `onError` hears a `ToolTokenUnavailableError` naming the address.
- One long turn keeps the token it read when it started.
- Work their backend starts with no page open saves the user's token with `stigmer.vault.setConnection` as that user first.
- If the server cannot take user tokens, a key of their own in the embedding settings' vaults plus the caller identity headers.
- A chat built from `@stigmer/react-core`'s hooks gets the same from `ToolTokensProvider`.
