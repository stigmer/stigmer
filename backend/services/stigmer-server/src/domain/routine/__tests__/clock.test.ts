/**
 * Pins the write path's clock steps (clock.ts) where the composed suite,
 * whose engine is a closed port, cannot reach them:
 *   - ArmRoutineArtifact mirrors the clock's fresh next_fire_at into the
 *     answered routine, materializing a status the routine did not carry,
 *     keeping what a status it did carry holds, and clears it when the
 *     clock answers paused;
 *   - ArmResumedRoutineArtifact arms the routine the resume loaded, at
 *     once, and answers with its next fire;
 *   - TeardownRoutineArtifact removes the deleted routine's clock by its
 *     id, asks nothing for a chain that names none, and logs a failure
 *     without failing the delete;
 *   - DeleteRoutineFires logs a fire ledger the store cannot remove and
 *     never fails the delete.
 *
 * The clock is a stub that answers a fixed stamp, or records what it was
 * asked; the store is a double
 * whose one method rejects.
 */
import { create } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";

import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineCommandController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/command_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { createLogger } from "../../../boot/logger.js";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { RESOURCE_ID_KEY } from "../../../pipeline/steps/delete.js";
import { EXISTING_RESOURCE_KEY } from "../../../pipeline/steps/load-existing.js";
import type { Store } from "../../../store/interface.js";
import {
  newArmResumedRoutineStep,
  newArmRoutineStep,
  newDeleteRoutineFiresStep,
  newTeardownRoutineArtifactStep,
} from "../clock.js";
import type { RoutineClock } from "../clock.js";
import { capturingLogger } from "./support.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });

const NEXT_FIRE = new Date("2026-10-18T09:00:00Z");

function stampingClock(stamp: Date | undefined): RoutineClock {
  return {
    ensureAndRecord: () => Promise.resolve(stamp),
    teardown: () => Promise.resolve(),
  };
}

function writeContext(withStatus: boolean) {
  const routine = create(RoutineSchema, {
    metadata: { id: "rtn_armed", org: "org_acme" },
    spec: { cron: "0 9 * * *", timeZone: "UTC", enabled: true },
    status: withStatus ? { nextFireAt: { seconds: 1n } } : undefined,
  });
  return new RequestContext(RoutineSchema, routine, testCallerIdentity(), ApiResourceKind.routine);
}

/** A request that names its routine by id alone, as delete and resume do. */
function deleteContext(id: string | undefined) {
  const input = RoutineCommandController.method.delete.input;
  const ctx = new RequestContext(
    input,
    create(input, { value: id ?? "" }),
    testCallerIdentity(),
    ApiResourceKind.routine,
  );
  if (id !== undefined) {
    ctx.set(RESOURCE_ID_KEY, id);
  }
  return ctx;
}

describe("ArmRoutineArtifact", () => {
  it("mirrors the clock's next fire into a routine that carried no status", async () => {
    const ctx = writeContext(false);
    await newArmRoutineStep(() => stampingClock(NEXT_FIRE), silentLogger).execute(ctx);
    expect(ctx.newState.status).toBeDefined();
    expect(timestampDate(ctx.newState.status!.nextFireAt!)).toEqual(NEXT_FIRE);
  });

  it("clears next_fire_at when the clock answers that the routine is paused", async () => {
    const ctx = writeContext(true);
    await newArmRoutineStep(() => stampingClock(undefined), silentLogger).execute(ctx);
    expect(ctx.newState.status?.nextFireAt).toBeUndefined();
  });

  it("keeps the rest of the status the routine carried", async () => {
    const ctx = writeContext(true);
    const lastFireAt = timestampFromDate(new Date("2026-10-17T09:00:00Z"));
    ctx.newState.status!.lastFireAt = lastFireAt;
    await newArmRoutineStep(() => stampingClock(NEXT_FIRE), silentLogger).execute(ctx);
    expect(ctx.newState.status?.lastFireAt).toEqual(lastFireAt);
    expect(timestampDate(ctx.newState.status!.nextFireAt!)).toEqual(NEXT_FIRE);
  });
});

describe("ArmResumedRoutineArtifact", () => {
  it("arms the routine the resume loaded, and answers with its next fire", async () => {
    const armed: string[] = [];
    const clock: RoutineClock = {
      ...stampingClock(NEXT_FIRE),
      ensureAndRecord: (routine) => {
        armed.push(routine.metadata?.id ?? "");
        return Promise.resolve(NEXT_FIRE);
      },
    };
    const ctx = deleteContext("rtn_armed");
    const resumed = writeContext(false).newState;
    ctx.set(EXISTING_RESOURCE_KEY, resumed);

    await newArmResumedRoutineStep(() => clock, silentLogger).execute(ctx);

    expect(armed).toEqual(["rtn_armed"]);
    expect(timestampDate(resumed.status!.nextFireAt!)).toEqual(NEXT_FIRE);
  });
});

describe("TeardownRoutineArtifact", () => {
  function recordingClock(teardown: () => Promise<void> = () => Promise.resolve()) {
    const asked: string[] = [];
    const clock: RoutineClock = {
      ...stampingClock(undefined),
      teardown: (routineId) => {
        asked.push(routineId);
        return teardown();
      },
    };
    return { clock, asked };
  }

  it("removes the deleted routine's clock by its id", async () => {
    const { clock, asked } = recordingClock();
    await newTeardownRoutineArtifactStep(() => clock, silentLogger).execute(deleteContext("rtn_gone"));
    expect(asked).toEqual(["rtn_gone"]);
  });

  it("asks nothing of the clock for a chain that names no routine", async () => {
    const { clock, asked } = recordingClock();
    for (const id of [undefined, ""]) {
      await newTeardownRoutineArtifactStep(() => clock, silentLogger).execute(deleteContext(id));
    }
    expect(asked).toEqual([]);
  });

  it("logs a clock it cannot remove and never fails the delete", async () => {
    const { logger, lines } = capturingLogger();
    const { clock } = recordingClock(() => Promise.reject(new Error("engine down")));
    await newTeardownRoutineArtifactStep(() => clock, logger).execute(deleteContext("rtn_gone"));
    expect(lines).toEqual([
      expect.objectContaining({ level: "warn", routine_id: "rtn_gone", error: "engine down" }),
    ]);
  });
});

describe("DeleteRoutineFires", () => {
  it("logs a fire ledger the store cannot remove and never fails the delete", async () => {
    const { logger, lines } = capturingLogger();
    const store = {
      deleteRoutineFiresByRoutine: () => Promise.reject(new Error("disk on fire")),
    } as unknown as Store;
    const ctx = deleteContext("rtn_gone");

    await newDeleteRoutineFiresStep(store, logger).execute(ctx);

    expect(lines).toEqual([
      expect.objectContaining({
        level: "warn",
        message: "Fire-ledger cleanup failed (non-fatal — orphaned rows answer no query; retention prunes them)",
        routine_id: "rtn_gone",
        error: "disk on fire",
      }),
    ]);
  });
});
