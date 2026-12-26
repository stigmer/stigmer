// Pins the terminal kit's data pickers over a fake client: AgentPicker shows
// its organization's agents and returns the one chosen on Enter, offers the
// built-in assistant as the first row only when a handler for it is given,
// and seeds its search box from `initialQuery`; SessionPicker loads recent
// activity via `listRecentActivity`, filters client-side by title and id,
// shows the relative last-active time, and returns the chosen entry. The pickers fetch and re-render on their own schedule, so every
// check waits, through `vi.waitFor`, until the frame or the callback it reads
// holds, never for a fixed delay that a slow or instrumented run outlasts.
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render } from "ink-testing-library";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { RecentActivityEntrySchema } from "@stigmer/apis/ai/stigmer/activity/v1/io_pb";
import { InkStigmerProvider } from "../provider.js";
import { AgentPicker } from "../components/AgentPicker.js";
import { SessionPicker } from "../components/SessionPicker.js";
import { fakeClient } from "./test-support.js";

const KEY = { enter: "\r" } as const;

// An agent as its organization's list answers it; the picker shows it as
// search would, by its qualified slug and description.
function agent(id: string, qualifiedSlug: string, description: string) {
  const [org, slug] = qualifiedSlug.split("/");
  return create(AgentSchema, { metadata: { id, org, slug }, spec: { description } });
}

function activityEntry(id: string, subject: string, updatedAtMs?: number) {
  return create(RecentActivityEntrySchema, {
    id,
    subject,
    ...(updatedAtMs !== undefined ? { updatedAt: timestampFromMs(updatedAtMs) } : {}),
  });
}

describe("AgentPicker", () => {
  it("renders search results and returns the chosen agent on Enter", async () => {
    const results = [
      agent("agt_1", "acme/alpha", "first"),
      agent("agt_2", "acme/beta", "second"),
    ];
    const client = fakeClient({
      agent: { list: vi.fn(async () => ({ entries: results, nextPageToken: "" })) },
    });
    const onSelect = vi.fn();

    const { lastFrame, stdin } = render(
      <InkStigmerProvider client={client}>
        <AgentPicker org="acme" onSelect={onSelect} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      const frame = lastFrame() ?? "";
      expect(frame).toContain("acme/alpha");
      expect(frame).toContain("first");
    });

    stdin.write(KEY.enter);
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onSelect.mock.calls[0]![0].id).toBe("agt_1");
  });

  it("offers the built-in assistant first when asked, and picks it without an agent", async () => {
    const results = [agent("agt_1", "acme/alpha", "first")];
    const client = fakeClient({
      agent: { list: vi.fn(async () => ({ entries: results, nextPageToken: "" })) },
    });
    const onSelect = vi.fn();
    const onSelectBuiltInAssistant = vi.fn();

    const { lastFrame, stdin } = render(
      <InkStigmerProvider client={client}>
        <AgentPicker
          org="acme"
          onSelect={onSelect}
          onSelectBuiltInAssistant={onSelectBuiltInAssistant}
          onCancel={vi.fn()}
        />
      </InkStigmerProvider>,
    );

    // Waits for the agent's row too: the order is only told once both are drawn.
    await vi.waitFor(() => {
      const frame = lastFrame() ?? "";
      expect(frame).toContain("Assistant (built-in)");
      expect(frame).toContain("acme/alpha");
      // First row: above every agent the search found.
      expect(frame.indexOf("Assistant (built-in)")).toBeLessThan(frame.indexOf("acme/alpha"));
    });

    stdin.write(KEY.enter);
    await vi.waitFor(() => expect(onSelectBuiltInAssistant).toHaveBeenCalledTimes(1));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("offers agents only when no built-in handler is given", async () => {
    const client = fakeClient({
      agent: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    });
    const { lastFrame } = render(
      <InkStigmerProvider client={client}>
        <AgentPicker org="acme" onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );
    // An absence is told only once the list is drawn: the empty label shows
    // when loading ends with no rows, and the assistant row, which comes from
    // props, would be among them by then.
    await vi.waitFor(() => expect(lastFrame() ?? "").toContain("no agents found"));
    expect(lastFrame() ?? "").not.toContain("Assistant (built-in)");
  });

  it("seeds the search box from initialQuery", async () => {
    const list = vi.fn(async () => ({ entries: [], nextPageToken: "" }));
    const query = vi.fn(async () => ({ entries: [], countsByKind: {}, nextPageToken: "" }));
    const client = fakeClient({ agent: { list }, search: { query } });

    const { lastFrame } = render(
      <InkStigmerProvider client={client}>
        <AgentPicker org="acme" initialQuery="deploy" onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    // The picker pre-fills the input with the unresolved query the user
    // already typed, on the re-render after its mount effect; useAgentSearch
    // then searches it (debounced).
    await vi.waitFor(() => expect(lastFrame() ?? "").toContain("deploy"));
  });
});

describe("SessionPicker", () => {
  it("loads from listRecentActivity (not session.list), filters by title, shows last active time, and returns the chosen entry", async () => {
    const twoHoursAgo = Date.now() - 2 * 3600 * 1000;
    const entries = [
      activityEntry("ses_1", "deploy staging", twoHoursAgo),
      activityEntry("ses_2", "review PR", twoHoursAgo),
      activityEntry("ses_3", "deploy prod", twoHoursAgo),
    ];
    const listRecentActivity = vi.fn(async () => ({ entries }));
    const sessionList = vi.fn(async () => ({ entries: [] }));
    const client = fakeClient({
      activity: { listRecentActivity },
      session: { list: sessionList },
    });
    const onSelect = vi.fn();

    const { lastFrame, stdin } = render(
      <InkStigmerProvider client={client}>
        <SessionPicker initialQuery="deploy" onSelect={onSelect} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    // The filter is seeded as initial state, so no frame shows the list
    // unfiltered; only the fetch is waited for.
    await vi.waitFor(() => {
      const frame = lastFrame() ?? "";
      expect(frame).toContain("deploy staging");
      expect(frame).toContain("deploy prod");
      expect(frame).toContain("2 hours ago");
      expect(frame).not.toContain("review PR");
    });

    expect(listRecentActivity).toHaveBeenCalledWith({ pageSize: 50, org: "" });
    expect(sessionList).not.toHaveBeenCalled();

    stdin.write(KEY.enter);
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onSelect.mock.calls[0]![0]).toEqual(entries[0]);
  });

  it("filters by session id", async () => {
    const entries = [
      activityEntry("ses_alpha", "first conversation"),
      activityEntry("ses_beta", "second conversation"),
    ];
    const listRecentActivity = vi.fn(async () => ({ entries }));
    const client = fakeClient({
      activity: { listRecentActivity },
    });
    const onSelect = vi.fn();

    const { lastFrame, stdin } = render(
      <InkStigmerProvider client={client}>
        <SessionPicker initialQuery="SES_BETA" onSelect={onSelect} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      const frame = lastFrame() ?? "";
      expect(frame).toContain("second conversation");
      expect(frame).not.toContain("first conversation");
    });

    stdin.write(KEY.enter);
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onSelect.mock.calls[0]![0].id).toBe("ses_beta");
  });

  it("shows all entries when no query is given", async () => {
    const entries = [
      activityEntry("ses_1", "first conversation"),
      activityEntry("ses_2", "second conversation"),
    ];
    const listRecentActivity = vi.fn(async () => ({ entries }));
    const client = fakeClient({
      activity: { listRecentActivity },
    });

    const { lastFrame } = render(
      <InkStigmerProvider client={client}>
        <SessionPicker onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      const frame = lastFrame() ?? "";
      expect(frame).toContain("first conversation");
      expect(frame).toContain("second conversation");
    });
  });

  it("shows an error instead of a list when listRecentActivity rejects", async () => {
    const listRecentActivity = vi.fn(async () => {
      throw new Error("network unavailable");
    });
    const client = fakeClient({
      activity: { listRecentActivity },
    });

    const { lastFrame } = render(
      <InkStigmerProvider client={client}>
        <SessionPicker onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      expect(lastFrame() ?? "").toContain("network unavailable");
    });
  });

  it("ignores a stale listRecentActivity response after pageSize changes", async () => {
    const resolvers: Array<(resp: { entries: ReturnType<typeof activityEntry>[] }) => void> = [];
    const listRecentActivity = vi.fn(
      () =>
        new Promise<{ entries: ReturnType<typeof activityEntry>[] }>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const client = fakeClient({
      activity: { listRecentActivity },
    });

    const { lastFrame, rerender } = render(
      <InkStigmerProvider client={client}>
        <SessionPicker pageSize={1} onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      expect(resolvers).toHaveLength(1);
    });

    rerender(
      <InkStigmerProvider client={client}>
        <SessionPicker pageSize={2} onSelect={vi.fn()} onCancel={vi.fn()} />
      </InkStigmerProvider>,
    );

    await vi.waitFor(() => {
      expect(resolvers).toHaveLength(2);
    });

    resolvers[1]!({ entries: [activityEntry("ses_fresh", "fresh session")] });
    await vi.waitFor(() => {
      expect(lastFrame() ?? "").toContain("fresh session");
    });

    resolvers[0]!({ entries: [activityEntry("ses_stale", "stale session")] });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const frame = lastFrame() ?? "";
    expect(frame).toContain("fresh session");
    expect(frame).not.toContain("stale session");
  });
});
