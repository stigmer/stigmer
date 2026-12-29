// How one seed runs on its stack: whether the scripted model answers, the
// one catalog model a real model's stack runs every version on, and whether
// routines are made held. A local stack has the scripted model, and its
// result is the record's; a shared stack (dev) has a real model, which costs
// money per try, so the seeder can put every run on one cheap model and hold
// every routine, so nothing fires on the sample's key after the seed.
//
// Each choice the drawing does not show is listed by `check` as a way the
// stack differs (`stackDifferencesOf` in scenes.ts).
// Domain: development tool (the sample organization).
import { clone, create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AgentSpecSchema,
  type AgentSpec,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { RunConfigSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/invocation_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

/** One seed's choices. */
export interface SeedMode {
  /** Whether the scripted model answers: a local stack run with `--fixtures`. */
  readonly scripted: boolean;
  /** The catalog model every version, eval run and judge runs on, or null for the record's models. */
  readonly model: string | null;
  /** Whether every routine is made held, the drawn ones that are on included. */
  readonly holdRoutines: boolean;
}

/** The record as drawn, answered by the scripted model. */
export const RECORD_MODE: SeedMode = {
  scripted: true,
  model: null,
  holdRoutines: false,
};

/** How long the seeder waits for each kind of act to end, in milliseconds. */
export interface Waits {
  /** A conversation's run, from its message to its end. */
  readonly conversation: number;
  /** A run's grade, from the run's end. */
  readonly score: number;
  /** An eval run, every try of every case. */
  readonly evalRun: number;
}

// The scripted model answers at once: a wait this long means something is stuck.
const SCRIPTED_WAITS: Waits = {
  conversation: 4 * 60_000,
  score: 4 * 60_000,
  evalRun: 30 * 60_000,
};

// A real model answers a turn with tools in about a minute, and an eval run of
// five cases at three tries, one try at a time where the record stops early,
// takes up to fifteen tries' worth: the waits leave room for a slow model.
const REAL_WAITS: Waits = {
  conversation: 15 * 60_000,
  score: 15 * 60_000,
  evalRun: 2 * 60 * 60_000,
};

/** The waits for this seed's model. */
export function waitsOf(mode: SeedMode): Waits {
  return mode.scripted ? SCRIPTED_WAITS : REAL_WAITS;
}

type Spec = MessageInitShape<typeof AgentSpecSchema>;

/**
 * An agent's versions put on one model. A version drawn on another model
 * than the agent's first ends its instructions with the drawn model's name:
 * the server keeps a version that repeats the one before it as that one, so
 * a version whose only change was its model (the twelve versions' version
 * 5, moved to Claude Opus) stays a version of its own, and its diff names
 * the model it was drawn on. A version that names no harness, which the
 * platform runs on Stigmer, names Stigmer, since a model is named with the
 * harness it was chosen for.
 */
export function onModel(specs: readonly Spec[], model: string): AgentSpec[] {
  // A copy of each, so the record's own specs keep their drawn models.
  const full = specs.map((spec) =>
    clone(AgentSpecSchema, create(AgentSpecSchema, spec)),
  );
  const first = full[0]?.runConfig?.modelName ?? "";
  for (const spec of full) {
    const drawn = spec.runConfig?.modelName ?? "";
    if (drawn !== "" && drawn !== first)
      spec.instructions = `${spec.instructions}\n\nThe drawing runs this version on ${drawn}.`;
    spec.runConfig ??= create(RunConfigSchema);
    spec.runConfig.modelName = model;
    if (spec.harness === Harness.UNSPECIFIED) spec.harness = Harness.STIGMER;
  }
  return full;
}

/** The provider a record model name belongs to. */
export function providerOf(shown: string): string {
  return shown.startsWith("GPT") ? "openai" : "anthropic";
}
