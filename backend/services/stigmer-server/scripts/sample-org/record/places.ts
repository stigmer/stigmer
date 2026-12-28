// Where the ledger reviewer runs, as the design's Where it runs screen
// draws it: Acme's places (WPLACES), Globex's (GPLACES), and the forty-five
// of "many" (manyPlaces), each with who made it, the record day, and the
// version it follows (a tag, "v<N>" for one version, or "" for the latest).
// Ported whole from the approved page.
// Domain: development tool (the sample organization).
import { isoDay, RECORD_NOW } from "./quality.js";

const DAY = 86_400_000;

/** One place: its kind, shown name, maker, record day, the version it follows, and the kind's own facts. */
export interface RecordPlace {
  readonly kind: "chat" | "slack" | "whatsapp" | "routine" | "agent";
  readonly name: string;
  readonly by: string;
  readonly ref: string;
  readonly d: string;
  readonly on: boolean;
  readonly sched?: string;
  readonly next?: string;
  readonly hidden?: readonly string[];
  readonly slug?: string;
  readonly pin?: number;
  readonly desc?: string;
}

export const WPLACES: Readonly<Record<string, RecordPlace>> = {
  chat: {
    kind: "chat",
    name: "Month-end questions",
    by: "ada",
    ref: "",
    d: "2026-05-02",
    on: true,
  },
  slack: {
    kind: "slack",
    name: "Slack #finance",
    by: "grace",
    ref: "stable",
    d: "2026-06-03",
    on: true,
  },
  check: {
    kind: "routine",
    name: "Month-end check",
    by: "ada",
    ref: "",
    d: "2026-04-28",
    on: true,
    sched: "The last weekday of each month, 07:00",
    next: "Jul 31, 07:00",
  },
  sweep: {
    kind: "routine",
    name: "Nightly sweep",
    by: "grace",
    ref: "v5",
    d: "2026-06-14",
    on: true,
    sched: "Every night at 02:00",
    next: "tonight, 02:00",
    hidden: ["reader"],
  },
  close: {
    kind: "agent",
    name: "Month-end close",
    slug: "month-end-close",
    by: "grace",
    ref: "",
    pin: 6,
    d: "2026-07-02",
    on: true,
    desc: "Runs the close checklist and hands each ledger question to the ledger reviewer.",
  },
};

export const GPLACES: Readonly<Record<string, RecordPlace>> = {
  gslack: {
    kind: "slack",
    name: "Slack #globex-close",
    by: "hedy",
    ref: "stable",
    d: "2026-07-01",
    on: true,
  },
  gctrl: {
    kind: "agent",
    name: "Globex controller",
    slug: "globex-controller",
    by: "hedy",
    ref: "",
    pin: 7,
    d: "2026-07-10",
    on: true,
    desc: "Globex's own close; hands ledger questions to Acme's ledger reviewer.",
  },
};

/** The forty-five places of "many", on the twelve-version agent. */
export function manyPlaces(): Readonly<Record<string, RecordPlace>> {
  const places: Record<string, RecordPlace> = {};
  const ents = [
    "Acme US",
    "Acme UK",
    "Acme DE",
    "Acme IN",
    "Acme JP",
    "Acme BR",
    "Acme CA",
    "Acme AU",
    "Acme FR",
    "Acme MX",
  ];
  const chats = [
    "Month-end questions",
    "Audit questions",
    "AP help",
    "AR help",
    "Close desk",
    "Payroll questions",
    "Tax desk",
  ];
  const slacks = ["#finance", "#ap", "#ar", "#controllers"];
  const ago = (days: number): string => isoDay(RECORD_NOW - days * DAY);
  chats.forEach((name, i) => {
    places[`c${i}`] = {
      kind: "chat",
      name,
      by: i % 3 !== 0 ? "ada" : "grace",
      ref: i === 5 ? "v11" : "",
      d: ago(60 + i * 5),
      on: true,
    };
  });
  slacks.forEach((name, i) => {
    places[`s${i}`] = {
      kind: "slack",
      name: `Slack ${name}`,
      by: "grace",
      ref: i < 2 ? "stable" : "",
      d: ago(40 + i * 3),
      on: true,
    };
  });
  places.w0 = {
    kind: "whatsapp",
    name: "WhatsApp +1 415 555 0134",
    by: "ada",
    ref: "v11",
    d: ago(20),
    on: true,
  };
  ["Daily cash check", "Weekly accruals", "Month-end check"].forEach((job, j) =>
    ents.forEach((ent, i) => {
      const k = j * 10 + i;
      const ref =
        k % 10 === 3
          ? "stable"
          : k % 10 === 7 && j < 2
            ? "v9"
            : k === 29
              ? "stable"
              : "";
      places[`r${k}`] = {
        kind: "routine",
        name: `${job}: ${ent}`,
        by: k % 4 === 1 ? "grace" : "ada",
        ref,
        d: ago(90 - k),
        on: k !== 18,
        sched:
          [
            "Every weekday at 06:30",
            "Mondays at 08:00",
            "The last weekday of each month, 07:00",
          ][j] ?? "",
        next: ["tomorrow, 06:30", "Jul 27, 08:00", "Jul 31, 07:00"][j] ?? "",
      };
    }),
  );
  places.a0 = { ...(WPLACES.close as RecordPlace), pin: 11 };
  places.a1 = {
    kind: "agent",
    name: "Audit prep",
    slug: "audit-prep",
    by: "ada",
    ref: "",
    pin: 12,
    d: "2026-07-18",
    on: true,
    desc: "Gathers the evidence each auditor asks for.",
  };
  places.a2 = {
    kind: "agent",
    name: "Vendor review",
    slug: "vendor-review",
    by: "ada",
    ref: "",
    pin: 9,
    d: "2026-06-21",
    on: true,
    desc: "Reviews a vendor's first quarter of invoices.",
  };
  return places;
}

/**
 * A drawn schedule as a five-field cron, in UTC. A cron has no last-weekday
 * mark, so "the last weekday of each month" runs on the 28th (scenes.ts
 * lists it).
 */
export function cronOf(sched: string): string {
  const crons: Record<string, string> = {
    "Every night at 02:00": "0 2 * * *",
    "Every weekday at 06:30": "30 6 * * 1-5",
    "Mondays at 08:00": "0 8 * * 1",
    "The last weekday of each month, 07:00": "0 7 28 * *",
  };
  const cron = crons[sched];
  if (cron === undefined)
    throw new Error(
      `the record draws a schedule the sample does not map: ${sched}`,
    );
  return cron;
}

/** A place's name as a slug. */
export function placeSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
