/**
 * Pins the activity handler: the newest-first order (equal
 * instants keep their load order), the
 * projection fields, the subject sentinels, the runtime-origin
 * exclusions, the page-size table (default 30 / cap 100 — the constants
 * conformance deliberately does not drive over the wire), the timestamp
 * fallback, the empty store, and the timestampAfter table.
 */
import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ListRecentActivityRequestSchema } from "@stigmer/apis/ai/stigmer/activity/v1/io_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { createLogger } from "../../../boot/logger.js";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import {
  tempStore,
  type TempStore,
} from "../../../store/sqlite/__tests__/support.js";
import {
  ActivityHandler,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  normalizePageSize,
  resolveSubject,
  timestampAfter,
} from "../handler.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => undefined,
});

function request(pageSize: number) {
  return create(ListRecentActivityRequestSchema, { pageSize, org: "" });
}

let temp: TempStore;
let handler: ActivityHandler;

beforeEach(() => {
  temp = tempStore();
  handler = new ActivityHandler(temp.store, silentLogger, undefined);
});

afterEach(async () => {
  await temp.cleanup();
});

async function seedSession(
  id: string,
  opts?: {
    subject?: string;
    labels?: Record<string, string>;
    routineId?: string;
    statusUpdatedAtSeconds?: number;
    statusUpdatedAtNanos?: number;
    specCreatedAtSeconds?: number;
  },
): Promise<void> {
  const statusAudit =
    opts?.statusUpdatedAtSeconds === undefined
      ? undefined
      : {
          updatedAt: {
            seconds: BigInt(opts.statusUpdatedAtSeconds),
            nanos: opts.statusUpdatedAtNanos ?? 0,
          },
        };
  const specAudit =
    opts?.specCreatedAtSeconds === undefined
      ? undefined
      : { createdAt: { seconds: BigInt(opts.specCreatedAtSeconds) } };
  const session = create(SessionSchema, {
    metadata: { id, name: id, org: "acme", labels: opts?.labels ?? {} },
    spec: { subject: opts?.subject ?? "" },
    status: { audit: { statusAudit, specAudit }, routineId: opts?.routineId ?? "" },
  });
  await temp.store.saveResource(
    ApiResourceKind.session,
    id,
    SessionSchema,
    session,
  );
}

describe("listRecentActivity", () => {
  it("lists the sessions newest-first", async () => {
    await seedSession("ses_old", {
      subject: "oldest",
      statusUpdatedAtSeconds: 100,
    });
    await seedSession("ses_mid", {
      subject: "middle",
      statusUpdatedAtSeconds: 200,
    });
    await seedSession("ses_new", {
      subject: "newest",
      statusUpdatedAtSeconds: 300,
    });

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());

    expect(response.entries.map((entry) => entry.id)).toEqual([
      "ses_new",
      "ses_mid",
      "ses_old",
    ]);
  });

  it("keeps the load order for sessions updated at the same instant (a stable sort)", async () => {
    for (const id of ["ses_a", "ses_b", "ses_c"]) {
      await seedSession(id, { subject: id, statusUpdatedAtSeconds: 500 });
    }

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());

    // The session index lists newest-created first; a tie-break by id would
    // read a, b, c instead.
    expect(response.entries.map((entry) => entry.id)).toEqual(["ses_c", "ses_b", "ses_a"]);
  });

  it("projects the sidebar fields", async () => {
    await seedSession("ses_1", {
      subject: "Plan the migration",
      statusUpdatedAtSeconds: 100,
    });

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());

    const session = response.entries.find((entry) => entry.id === "ses_1");
    expect(session?.subject).toBe("Plan the migration");
    expect(session?.updatedAt).toBeDefined();
  });

  it("maps the subject sentinels to display placeholders", async () => {
    await seedSession("ses_auto", {
      subject: "Auto-created session",
      statusUpdatedAtSeconds: 100,
    });
    await seedSession("ses_empty", {
      subject: "",
      statusUpdatedAtSeconds: 200,
    });

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());
    const byId = new Map(response.entries.map((entry) => [entry.id, entry]));

    expect(byId.get("ses_auto")?.subject).toBe("Untitled session");
    expect(byId.get("ses_empty")?.subject).toBe("Untitled session");
  });

  it("excludes runtime-origin sessions for every label key", async () => {
    await seedSession("ses_console", {
      subject: "personal",
      statusUpdatedAtSeconds: 100,
    });
    // A chat link's guest conversations carry the channel id since the
    // share and the agent channel merged into one channel kind (the store's
    // merge relabels the stored ones), so the channel id covers them.
    const labeled: Array<[id: string, key: string]> = [
      ["ses_channel", "stigmer.ai/channel-id"],
      ["ses_guest", "stigmer.ai/guest-cookie-id"],
      ["ses_routine", "stigmer.ai/routine-id"],
      ["ses_eval_run_try", "stigmer.ai/eval-run"],
    ];
    for (const [id, key] of labeled) {
      await seedSession(id, {
        subject: "runtime",
        labels: { [key]: "x" },
        statusUpdatedAtSeconds: 200,
      });
    }

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());
    const ids = response.entries.map((entry) => entry.id);

    expect(ids).toContain("ses_console");
    for (const [id] of labeled) {
      expect(ids, `${id} must be excluded`).not.toContain(id);
    }
  });

  it("excludes a conversation a routine started, which the run leaves only in status.routine_id", async () => {
    // The routine puts its label on the run, not on the conversation the run
    // creates; the conversation records only status.routine_id.
    await seedSession("ses_routine_started", {
      subject: "Fee reminder",
      routineId: "rtn_01daily",
      statusUpdatedAtSeconds: 300,
    });
    await seedSession("ses_mine", {
      subject: "Mine",
      statusUpdatedAtSeconds: 100,
    });

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());

    expect(response.entries.map((entry) => entry.id)).toEqual(["ses_mine"]);
  });

  it("trims to page_size keeping the newest; zero and negatives mean the default page", async () => {
    for (let i = 0; i < 3; i++) {
      await seedSession(`ses_${i}`, {
        subject: `s${i}`,
        statusUpdatedAtSeconds: 100 + i,
      });
    }

    const trimmed = await handler.listRecentActivity(request(1), testCallerIdentity());
    expect(trimmed.entries.map((entry) => entry.id)).toEqual(["ses_2"]);

    for (const pageSize of [0, -5]) {
      const response = await handler.listRecentActivity(request(pageSize), testCallerIdentity());
      expect(response.entries).toHaveLength(3);
    }

    const oversize = await handler.listRecentActivity(request(100_000), testCallerIdentity());
    expect(oversize.entries).toHaveLength(3);
  });

  it("falls back to specAudit.createdAt when the status audit is unstamped", async () => {
    await seedSession("ses_stamped", {
      subject: "stamped",
      statusUpdatedAtSeconds: 100,
    });
    await seedSession("ses_fallback", {
      subject: "fallback",
      specCreatedAtSeconds: 200,
    });

    const response = await handler.listRecentActivity(request(100), testCallerIdentity());

    expect(response.entries.map((entry) => entry.id)).toEqual([
      "ses_fallback",
      "ses_stamped",
    ]);
  });

  it("answers an empty store with an empty page", async () => {
    const response = await handler.listRecentActivity(request(10), testCallerIdentity());
    expect(response.entries).toEqual([]);
  });
});

describe("normalizePageSize (its table)", () => {
  it("folds out-of-range values into range", () => {
    expect(normalizePageSize(0)).toBe(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(-1)).toBe(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(1)).toBe(1);
    expect(normalizePageSize(30)).toBe(30);
    expect(normalizePageSize(100)).toBe(MAX_PAGE_SIZE);
    expect(normalizePageSize(101)).toBe(MAX_PAGE_SIZE);
    expect(normalizePageSize(100_000)).toBe(MAX_PAGE_SIZE);
  });
});

describe("resolveSubject", () => {
  it("maps the sentinel and emptiness to the placeholder, passes real titles", () => {
    expect(resolveSubject("")).toBe("Untitled session");
    expect(resolveSubject("Auto-created session")).toBe("Untitled session");
    expect(resolveSubject("Real title")).toBe("Real title");
  });
});

describe("timestampAfter (its table)", () => {
  const ts = (seconds: number, nanos = 0) =>
    create(TimestampSchema, { seconds: BigInt(seconds), nanos });

  it("compares seconds first, then nanos, strictly", () => {
    expect(timestampAfter(ts(2), ts(1))).toBe(true);
    expect(timestampAfter(ts(1), ts(2))).toBe(false);
    expect(timestampAfter(ts(1, 5), ts(1, 3))).toBe(true);
    expect(timestampAfter(ts(1, 3), ts(1, 5))).toBe(false);
    // Strictly after: equality is false on both sides (the stable-sort
    // tie contract depends on it).
    expect(timestampAfter(ts(1, 1), ts(1, 1))).toBe(false);
    expect(timestampAfter(undefined, undefined)).toBe(false);
  });
});
