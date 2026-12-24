/**
 * The places a version change reaches, as the Versions tab says them:
 * Tag it names who follows the tag and what moving it does; Go back's
 * boxes name what moves at once (the channels and routines following the
 * current version, never a listing agent, which keeps its pin) and what
 * stays, each with how it keeps its version; the current-again line names
 * where the newer versions still run, or "nowhere today". Each names
 * three places, then how many more, with Where it runs to list them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { BackMoves, BackStays, NewerRuns, TagReach, listWords } from "../VersionReach";
import { channelPlace, countByRoom, listerPlace, routinePlace, type WherePlace } from "../places";
import type { AgentPlaces, PlaceRead } from "../useAgentPlaces";
import type { NamedVersions } from "../useNamedVersions";

afterEach(cleanup);

const hash = (n: number) => String(n).repeat(64);
const TAGS: Record<string, string> = { stable: hash(7) };

const chat = (id: string, version = "", kind: "web" | "slack" = "web") =>
  channelPlace(
    create(ChannelSchema, {
      metadata: { id, name: id },
      spec: { agentRef: { slug: "ledger", version }, type: { case: kind, value: {} } },
    }),
  );
const routine = (id: string, version = "") =>
  routinePlace(create(RoutineSchema, { metadata: { id, name: id }, spec: { agent: { agentRef: { slug: "ledger", version } } } }));
const lister = (id: string, pin: string) =>
  listerPlace(
    create(AgentSchema, { metadata: { id, name: id }, spec: { subagents: [{ slug: "ledger", id: "agt_ledger", version: pin }] } }),
    "agt_ledger",
  );

function read<P extends WherePlace>(places: P[]): PlaceRead<P> {
  return { places, isLoading: false, error: null, unsupported: false, notTheirs: false, refetch: () => undefined };
}

/** The places as the page's read hands them, over versions 1 to 9 with version 8 current. */
function placesOf(all: WherePlace[], current = hash(8)): AgentPlaces {
  const numberOf = (h: string) => (/^(\d)\1{63}$/.test(h) ? Number(h[0]) : undefined);
  const versions = {
    current,
    holderOf: (tag: string) => TAGS[tag] ?? null,
    nameOf: (h: string) => `Version ${numberOf(h) ?? "?"}`,
    numberOf,
    tagOf: (h: string) => Object.keys(TAGS).find((tag) => TAGS[tag] === h),
  } as unknown as NamedVersions;
  return {
    channels: read(all.filter((place) => place.room === "channels") as never[]),
    routines: read(all.filter((place) => place.room === "routines") as never[]),
    agents: read(all.filter((place) => place.room === "agents") as never[]),
    all,
    counts: countByRoom(all),
    count: all.length,
    isLowerBound: false,
    versions,
    viewer: { guest: false, orgId: "org_acme" },
  } as AgentPlaces;
}

describe("listWords", () => {
  it("joins up to four, and past four names three and how many more", () => {
    render(<p>{listWords(["a", "b", "c", "d"], (count) => `${count} more`)}</p>);
    expect(screen.getByText("a, b, c and d")).toBeTruthy();
    cleanup();
    render(<p>{listWords(["a", "b", "c", "d", "e"], (count) => `${count} more`)}</p>);
    expect(screen.getByText("a, b, c and 2 more")).toBeTruthy();
  });
});

describe("TagReach", () => {
  it("names the one place following the tag and what moving it starts", () => {
    render(<TagReach places={placesOf([chat("Slack #finance", "stable", "slack"), routine("Nightly sweep")])} tag="stable" targetHash={hash(5)} />);
    expect(
      screen.getByText(
        (_, node) =>
          node?.tagName === "P" &&
          node.textContent === "Slack #finance follows stable. Moving it here starts Slack #finance\u2019s new conversations on version 5; ones under way keep theirs.",
      ),
    ).toBeTruthy();
  });

  it("says nothing names a new tag yet", () => {
    render(<TagReach places={placesOf([chat("Month-end questions")])} tag="beta" targetHash={hash(6)} />);
    expect(screen.getByText(/Nothing you can see names/).textContent).toBe(
      "Nothing you can see names beta yet. Channels, routines and code that name it will start on version 6.",
    );
  });

  it("names three followers, then how many more, with Where it runs to list them", () => {
    const onOpenWhere = vi.fn();
    const followers = ["a", "b", "c", "d", "e"].map((id) => chat(id, "stable"));
    render(<TagReach places={placesOf(followers)} tag="stable" targetHash={hash(5)} onOpenWhere={onOpenWhere} />);
    expect(screen.getByText(/^a, b, c and 2 more places;/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Where it runs" }));
    expect(onOpenWhere).toHaveBeenCalled();
  });
});

describe("Go back's boxes", () => {
  const all = [chat("Month-end questions"), chat("#finance", "stable", "slack"), routine("Nightly sweep", hash(5)), lister("Month-end close", hash(6)), routine("Weekly", "nightly")];

  it("moves the channels and routines following the current version, never a listing agent", () => {
    render(
      <p>
        <BackMoves places={placesOf(all)} />
      </p>,
    );
    expect(screen.getByText(/^New conversations,/).textContent).toBe(
      "New conversations, the chat link Month-end questions, and code that asks for the current version.",
    );
  });

  it("keeps every place that names a tag or a version, saying how", () => {
    render(
      <div>
        <BackStays places={placesOf(all)} />
      </div>,
    );
    expect(screen.getByText(/^#finance/).textContent).toBe("#finance follows stable, on version 7.");
    expect(screen.getByText(/^Nightly sweep/).textContent).toBe("Nightly sweep is held on version 5.");
    expect(screen.getByText(/^Month-end close/).textContent).toBe("Month-end close stays on version 6, the version it was saved with.");
    expect(screen.getByText(/^Weekly/).textContent).toBe("Weekly names nightly, which no version has.");
  });

  it("names each kind of place that moves, and past four, how many more, with Where it runs as words when the host can't open it", () => {
    render(
      <p>
        <BackMoves places={placesOf([routine("Nightly sweep"), chat("#finance", "", "slack")])} />
      </p>,
    );
    expect(screen.getByText(/^New conversations,/).textContent).toBe(
      "New conversations, the routine Nightly sweep and the Slack channel #finance, and code that asks for the current version.",
    );
    cleanup();
    render(
      <p>
        <BackMoves places={placesOf(["a", "b", "c", "d", "e"].map((id) => chat(id)))} />
      </p>,
    );
    expect(screen.getByText(/^New conversations,/).textContent).toBe(
      "New conversations, the chat link a, the chat link b, the chat link c and 2 more channels and routines (Where it runs lists them), and code that asks for the current version.",
    );
    expect(screen.queryByRole("button", { name: "Where it runs" })).toBeNull();
  });

  it("draws no stays box when every place follows the current version", () => {
    const { container } = render(
      <div>
        <BackStays places={placesOf([chat("Month-end questions")])} />
      </div>,
    );
    expect(container.textContent).toBe("");
  });
});

describe("NewerRuns", () => {
  it("says a newer version runs nowhere when nothing names it", () => {
    render(
      <p>
        <NewerRuns places={placesOf([chat("Month-end questions")], hash(6))} currentNumber={6} total={7} />
      </p>,
    );
    expect(screen.getByText("Version 7 runs only where something names it: nowhere today.")).toBeTruthy();
  });

  it("names the places that still get a newer version, and how", () => {
    render(
      <p>
        <NewerRuns places={placesOf([chat("#finance", "stable", "slack"), lister("Month-end close", hash(8)), chat("Month-end questions")], hash(6))} currentNumber={6} total={8} />
      </p>,
    );
    expect(screen.getByText(/^Versions 7 to 8 run/).textContent).toBe(
      "Versions 7 to 8 run only where something names them: #finance gets version 7, through stable and Month-end close gets version 8, the version it was saved with.",
    );
  });

  it("passes over a place naming a tag no version has, and past four names three and how many more", () => {
    const onOpenWhere = vi.fn();
    const held = ["a", "b", "c", "d", "e"].map((id) => routine(id, hash(8)));
    render(
      <p>
        <NewerRuns places={placesOf([chat("Night chat", "nightly"), ...held], hash(6))} currentNumber={6} total={8} onOpenWhere={onOpenWhere} />
      </p>,
    );
    expect(screen.getByText(/^Versions 7 to 8 run/).textContent).toBe(
      "Versions 7 to 8 run only where something names them: a gets version 8, b gets version 8, c gets version 8 and 2 more places; Where it runs lists them.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Where it runs" }));
    expect(onOpenWhere).toHaveBeenCalled();
  });

  it("says nothing when the current version is the newest", () => {
    const { container } = render(
      <p>
        <NewerRuns places={placesOf([], hash(8))} currentNumber={8} total={8} />
      </p>,
    );
    expect(container.textContent).toBe("");
  });
});
