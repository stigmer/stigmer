---
type: llm
---

PASS if the answer makes this point, in substance (in its own words):

Makes an Agent that calls the shop's own tools (such as `look_up_order`) and connects it to the shop's tool server as a signed-in customer, with that customer's own token (fetched from the shop and saved to Stigmer), never the shop's key or a shared one. Wiring the shop's chat to send each customer's token (`toolTokens`) is welcome, not required: the person asked to see the call before wiring it into their own app.
