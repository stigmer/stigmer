// ---------------------------------------------------------------------------
// The Conversations routes — placeholders the shell draws around
//
// AppShell draws the Conversations area for `/conversations…` and the session
// zone alike, so the routes themselves draw nothing: a route that drew a page
// would show the area twice. The conversation route also names one static
// path, so the export writes the fallback file deep links are served from.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";

import ConversationsRoute from "../page";
import ConversationDetailRoute, { generateStaticParams } from "../[channelId]/[key]/page";

describe("Conversations routes", () => {
  it("draw nothing of their own", () => {
    expect(render(<ConversationsRoute />).container.innerHTML).toBe("");
    expect(render(<ConversationDetailRoute />).container.innerHTML).toBe("");
  });

  it("export one placeholder conversation, for the deep-link fallback", async () => {
    await expect(generateStaticParams()).resolves.toEqual([
      { channelId: "__placeholder__", key: "__placeholder__" },
    ]);
  });
});
