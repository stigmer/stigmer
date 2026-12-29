// Where each drawn state at rest lives: four organizations,
// each named for what it shows. Acme tells the story as drawn; Acme Lab
// holds one agent per other state that needs its own history, named for
// the state, so its list is a table of contents; Globex is Acme's child,
// for the guest; Acme New has no agents. Each scene says which record
// world fills it, whose versions it applies, and whether its openable
// answers and eval runs are made live (the rest of its history is counted
// only). Every way a scene differs from its drawing is listed here, for
// the checklist to print and the walk to rule.
// Domain: development tool (the sample organization).

import type { SeedMode } from "./mode.js";

/** Which version history a scene's agent is applied with. */
export type VersionStory =
  | "eight"
  | "seven"
  | "twelve"
  | "one"
  | "sixty"
  | "variance";

/** One agent that holds a drawn state at rest. */
export interface Scene {
  readonly org: "acme" | "acme-lab" | "globex";
  readonly slug: string;
  readonly name: string;
  /** The Quality world (record/quality.ts `world`) its counts come from; null for none. */
  readonly world: string | null;
  readonly versions: VersionStory;
  /** Its openable answers are made as real conversations. */
  readonly liveLooks: boolean;
  /** Its eval runs are run for real. */
  readonly liveEvals: boolean;
  /** The drawn states it holds, as "<screen>:<state>". */
  readonly states: readonly string[];
  /** How it differs from its drawings, and why. */
  readonly differs: readonly string[];
}

const LAB_NAME = (what: string): string => `Ledger reviewer, ${what}`;

export const SCENES: readonly Scene[] = [
  {
    org: "acme",
    slug: "ledger-reviewer",
    name: "Ledger reviewer",
    world: "down",
    versions: "eight",
    liveLooks: true,
    liveEvals: true,
    states: [
      "quality:down",
      "versions:main",
      "versions:back",
      "versions:done",
      "versions:going",
      "versions:tagfail",
      "where:main",
      "where:chtag",
      "where:held",
      "where:done",
      "where:update",
      "where:notowner",
      "list:full",
    ],
    differs: [
      "Acme's list holds the ledger reviewer's subagents and the agent that lists it, so it shows 10 agents where the drawing shows 8.",
    ],
  },
  {
    org: "acme",
    slug: "variance-reporter",
    name: "Variance Reporter",
    world: "embed",
    versions: "variance",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:embed", "overview:example"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-main",
    name: LAB_NAME("everything on"),
    world: "main",
    versions: "seven",
    liveLooks: true,
    liveEvals: true,
    states: ["quality:main", "versions:seven"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-calm",
    name: LAB_NAME("nothing needs a look"),
    world: "calm",
    versions: "seven",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:calm"],
    differs: ["Its tests never ran: its Tests room reads as not run."],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-quiet",
    name: LAB_NAME("not used these 30 days"),
    world: "quiet",
    versions: "seven",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:quiet"],
    differs: ["Its tests never ran: its Tests room reads as not run."],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-nokey",
    name: LAB_NAME("judge has no key"),
    world: "nokey",
    versions: "seven",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:nokey"],
    differs: [
      "The judge's model is GPT-4o, the catalog's OpenAI model, not the drawing's GPT-5.2.",
      "Its answers that need a look are counted, not listed.",
    ],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-limit",
    name: LAB_NAME("judge reached its limit"),
    world: "limit",
    versions: "seven",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:limit"],
    differs: ["Its answers that need a look are counted, not listed."],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-never",
    name: LAB_NAME("tests not run on this version"),
    world: "never",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:never"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-one",
    name: LAB_NAME("only one test ran"),
    world: "one",
    versions: "eight",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:one"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-stopped",
    name: LAB_NAME("tests stopped at the limit"),
    world: "stopped",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:stopped"],
    differs: [
      "Its stopped run finished late-invoice, never-wrote-the-report and posted-without-asking, where the drawing shows never-wrote-the-report, posted-without-asking and rent-over-budget: the server runs cases in path order. The numbers are the drawing's.",
    ],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-cancelled",
    name: LAB_NAME("tests cancelled"),
    world: "cancelled",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:cancelled"],
    differs: [
      "Its cancelled run finished late-invoice, where the drawing shows never-wrote-the-report: the server runs cases in path order. The numbers are the drawing's.",
    ],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-nostart",
    name: LAB_NAME("a test run that could not start"),
    world: "nostart",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:nostart"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-cant",
    name: LAB_NAME("a test that cannot run"),
    world: "cant",
    versions: "eight",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:cant"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-versus",
    name: LAB_NAME("two versions side by side"),
    world: "versus",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:versus"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-plugin",
    name: LAB_NAME("only a plugin's tests"),
    world: "plugin",
    versions: "seven",
    liveLooks: false,
    liveEvals: true,
    states: ["quality:plugin"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-new",
    name: LAB_NAME("nobody has used it"),
    world: "new",
    versions: "one",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:new", "versions:one"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-many",
    name: LAB_NAME("a lot of everything"),
    world: "many",
    versions: "twelve",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:many", "versions:twelve", "where:many"],
    differs: [
      "Its 45 answers that need a look are counted, not listed.",
      "Its 36 own cases are made, in their two folders; its 28 plugin cases and its eval runs are not.",
    ],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-busy",
    name: LAB_NAME("thousands of answers"),
    world: "busy",
    versions: "twelve",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:busy"],
    differs: [
      "Its 45 answers that need a look are counted, not listed.",
      "Its 36 own cases are made, in their two folders; its 28 plugin cases and its eval runs are not.",
    ],
  },
  {
    org: "acme-lab",
    slug: "ledger-reviewer-toomany",
    name: LAB_NAME("too many to count"),
    world: "toomany",
    versions: "seven",
    liveLooks: false,
    liveEvals: false,
    states: ["quality:toomany"],
    differs: [],
  },
  {
    org: "acme-lab",
    slug: "invoice-matcher",
    name: "Invoice Matcher",
    world: null,
    versions: "sixty",
    liveLooks: false,
    liveEvals: false,
    states: ["versions:sixty"],
    differs: [
      "It names no ledger server: the deploy key saves all sixty versions, and only an admin may add an MCP server to an agent.",
      "Each version's instructions end with its revision number: the record's rules repeat every 21 versions, and the server keeps a repeat as the version it repeats.",
    ],
  },
  {
    org: "globex",
    slug: "globex-controller",
    name: "Globex controller",
    world: null,
    versions: "one",
    liveLooks: false,
    liveEvals: false,
    states: ["where:main"],
    differs: [],
  },
];

/** The drawn states no scene holds: an act from a state at rest, in flight, or a failure, each with where it starts. */
export const WALKED_LIVE: ReadonlyArray<
  readonly [state: string, from: string]
> = [
  ["quality:made", "quality:main, Make a test on Vendor credits for July"],
  ["quality:ran", "quality:made, Run the new test"],
  ["quality:fresh", "versions:main, after saving new instructions"],
  ["quality:after", "quality:fresh, Run evals"],
  ["quality:running", "quality:main, Run evals (while it runs)"],
  [
    "quality:grading",
    "quality:main, a new conversation while the judge grades it",
  ],
  ["versions:going", "versions:main, Go back to version 5"],
  ["versions:back", "versions:going, once it saved"],
  ["list:first", "acme-new, New agent"],
  ["list:empty", "acme-new, before the first agent"],
];

/** States walked as their gallery picture, never on the server: loading, and every failure (blocked in the browser locally). */
export const GALLERY_ONLY: readonly string[] = [
  "quality:loading",
  "quality:failcounts",
  "quality:faillook",
  "quality:failtests",
  "quality:failjudge",
  "versions:loading",
  "versions:failed",
  "versions:sixtyfail",
  "versions:conflict",
  "versions:refusemcp",
  "versions:refusesub",
  "where:loading",
  "where:failch",
  "where:failrt",
  "where:failag",
  "list:loading",
  "list:failed",
  "list:more-failed",
];

/** Differences every scene shares, from the stack itself, whatever its model. */
const STACK_DIFFERENCES: readonly string[] = [
  "Weekdays move with the clock: the record's weekend gaps fall on other days.",
  "Version 1 runs on the Stigmer engine: the server refuses the Claude Agent engine on an agent with no computer.",
  "Version 2 has a computer: the server refuses a hook on an agent without one, and version 2 holds the ask-first hook.",
  "The model the drawing calls Claude Sonnet 4.5 is not in the catalog; versions 1 to 3 run on Claude Sonnet 4.6.",
  'The routine drawn as "the last weekday of each month, 07:00" runs on the 28th at 07:00: a schedule takes five fields, with no last-weekday mark.',
  "A Slack channel waits for its workspace to be installed: the local stack has no Slack to install it into.",
  "Grace and the build key can save versions of the ledger reviewer because Ada shared it with them as editors: the cloud lets only an agent's owner, an admin or an editor save it.",
  "Month-end close and Globex controller list the ledger reviewer at version 3, not the drawn 6 and 7: a subagent may not list subagents of its own, and the ledger reviewer has subagents from version 4. The drawing shows what the server refuses.",
  '"Many" shows no agents that list it (the drawing has three): every one of its twelve versions has subagents.',
  '"Many" has no WhatsApp number: a WhatsApp channel needs a business number the local stack does not have.',
  "Every chat link and Slack channel is made by Ada, where the drawing has Grace make Slack #finance: a channel is the agent owner's act, and an admin's.",
  "Globex has no Slack #globex-close on Acme's ledger reviewer: a channel lives in its agent's organization.",
  "An answer that needs a look opens for the person who asked it: a conversation is its asker's own, so Grace does not see the reader's \"Anything odd in travel this month?\" the drawing lets her open, and Ada sees none of them.",
  "The agents list shows when each agent was made: Acme's ledger reviewer reads \"Made by ada lovelace\" on its version 1's day, months back, and sorts last, where the drawing's list has it first, \"3 days ago\" (the drawing's list and its versions disagree; the row's day is its making).",
  "Every agent shows the default picture: a picture is a public image URL, and the sample sets none.",
  'The ledger reviewer\'s badge reads "Child organizations", not "Organization": Acme shares it with its child organizations so Globex can see it.',
  "Needs a look counts every answer with a problem, the counted history's included (\"20+\" where the drawing has 3), and those have no conversation: only the record's answers open.",
  'The run drawn "2 tests from ledger-tools" reads "Vendor lookup typo and Reconcile bank feed only": ledger-tools holds a third case, so the run picks its two by name. Runs of five cases on the agent that holds a sixth read "All 5 cases it had then": its sixth came after them.',
  'Moving a subagent from "its version 2" to "latest" pins it to its newest version: the server saves "latest" as the version it is at that moment, so receipt-matcher has a version 3 and version 7 of the ledger reviewer names it.',
];

/**
 * How this stack differs from the drawing: what every stack shares, then
 * what this seed's mode adds. The scripted model runs on the local stack,
 * whose sign-in names a person from their address.
 */
export function stackDifferencesOf(mode: SeedMode): string[] {
  const cost =
    mode.model ?? (mode.scripted ? "the fake model" : "the stack's model");
  return [
    ...(mode.scripted
      ? [
          'Locally, people\'s names show in lowercase, from their address ("grace hopper"), not "Grace Hopper" (the local tenant names a person from their address).',
        ]
      : []),
    ...STACK_DIFFERENCES,
    `Eval runs cost what ${cost}'s answers cost, not the drawn amounts.`,
    ...(mode.scripted
      ? []
      : [
          "A run the drawing stops at its cost limit runs under a limit set from the scripted model's costs, so on a real model it stops after another number of tries than drawn.",
        ]),
    ...(mode.model === null
      ? []
      : [
          `Every version, eval run and judge runs on ${mode.model}, where the drawing names Claude Sonnet 4.6, Claude Opus 4.6 and GPT-5.2; a version drawn on another model than its agent's first ends its instructions with that model's name, so it stays a version of its own. The judge of "judge has no key" keeps GPT-4o: its organization holds no OpenAI key, which is the state drawn.`,
        ]),
    mode.holdRoutines
      ? "Every routine is held, where the drawing shows most of them on, so none fires a run on the sample's key after the seed."
      : "Routines are on, as drawn, so each one that fires adds a real run to its agent's counts: check names the drift.",
  ];
}
