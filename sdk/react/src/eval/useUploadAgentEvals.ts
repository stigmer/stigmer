"use client";

/**
 * Behaviour hook behind uploading an evals/ folder to an agent: a folder,
 * a zip or a drop becomes a preview of what the push would change, then a
 * push of exactly what was previewed.
 *
 * The pick arrives through the plugin upload's own picks
 * (`plugin/sources/local.ts`: `folderPickFromInput`, `zipPick`,
 * `dropPick`) and is prepared as the CLI prepares `stigmer push eval`
 * (`prepareEvalFromTree`: the folder's ignore files, an over-budget
 * selection refused before its bytes are read, `results/` left out, one
 * digest for one folder). The agent's evals are read as the push meets
 * them, and the preview says what the push changes (`evalPushChange`:
 * which cases it removes, which it adds), the folder's findings, and a
 * refusal the server would make.
 *
 * A push replaces the agent's cases whole, so a push that removes cases is
 * refused here unless the caller says the person confirmed it. The push
 * names the version the preview read; when someone changed the evals since
 * (`EVALS_CHANGED`), the hook reads them again and shows a new preview
 * against them, never pushing on its own. `force` pushes over whatever is
 * current and is for a person who chose to replace it.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useCallback, useMemo, useState } from "react";
import { create } from "@bufbuild/protobuf";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type { EvalSuiteFinding } from "@stigmer/plugin-package";
import {
  type EvalHead,
  type EvalPushChange,
  type PreparedEval,
  evalPushChange,
  prepareEvalFromTree,
  removesCases,
} from "@stigmer/plugin-package/client";
import type { Stigmer } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { formatMib } from "../plugin/sources/types.js";
import {
  type LocalPick,
  LocalPluginError,
  dropPick,
  folderPickFromInput,
  zipPick,
} from "../plugin/sources/local.js";
import { agentRefOf, evalsChanged, readEvalHead } from "./agent-evals.js";

/**
 * The most bytes an evals/ folder's selected files may total: the server's
 * archive cap (`MAX_ZIP_SIZE`, stigmer-server `archive/limits.ts`), refused
 * here before a selected byte is read.
 */
export const MAX_EVAL_UPLOAD_BYTES = 100 * 1024 * 1024;

/** What the push of a picked folder would do, read against the agent's evals. */
export interface AgentEvalsUploadPreview {
  /** The folder's or the zip's name, for sentences. */
  readonly name: string;
  /** The prepared folder: its reading, the archive a push sends and its digest. */
  readonly prepared: PreparedEval;
  /** The agent's evals as read; `undefined` when it has none, so the push makes them. */
  readonly head: EvalHead | undefined;
  /** What the push changes in the agent's cases. */
  readonly change: EvalPushChange;
  /** Whether the push removes a case the evals hold: the push then needs the person's confirmation. */
  readonly removesCases: boolean;
  /** The folder's findings: a case that does not load, a mock that is not read, as the server would say. */
  readonly findings: readonly EvalSuiteFinding[];
  /** `true` when this preview replaced one whose push was refused because the evals changed after it was read. */
  readonly evalsChangedSince: boolean;
}

/** A folder this hook refuses before any push, in the words of why. */
export class EvalUploadRefusal extends Error {
  constructor(
    message: string,
    readonly reason: "plugin-folder" | "no-cases" | "too-large",
    readonly findings: readonly EvalSuiteFinding[] = [],
  ) {
    super(message);
    this.name = "EvalUploadRefusal";
  }
}

export type AgentEvalsUploadPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "preparing"; readonly name: string }
  | { readonly kind: "previewed"; readonly preview: AgentEvalsUploadPreview }
  /** A refusal of the pick (`LocalPluginError`), of the folder (`EvalUploadRefusal`), or a failed read of the evals. */
  | { readonly kind: "refused"; readonly error: Error; readonly pick: LocalPick["kind"] | null };

/** How the previewed folder is pushed. */
export interface PushAgentEvalsOptions {
  /** The person confirmed the cases the preview says the push removes. Without it, such a push is refused. */
  readonly removeCases?: boolean;
  /** Push over whatever version is current, even one written after the preview read the evals. */
  readonly force?: boolean;
  /** The new version's message, such as the commit the folder came from. */
  readonly message?: string;
  /** A tag to move to the new version. */
  readonly tag?: string;
}

/** Return value of {@link useUploadAgentEvals}. */
export interface UseUploadAgentEvalsReturn {
  readonly phase: AgentEvalsUploadPhase;
  /** The files of an `<input type="file" webkitdirectory multiple>` pick. */
  readonly fromFolderInput: (files: ArrayLike<File>) => Promise<void>;
  /** One `.zip` file, from an input or a drop. */
  readonly fromZip: (file: File) => Promise<void>;
  /** The items of a drop: a directory is walked, a `.zip` is read, anything else is refused. */
  readonly fromDrop: (items: DataTransferItemList, files: FileList) => Promise<void>;
  /**
   * Push the previewed folder. Resolves with the evals at their new
   * version, or `null` when the evals changed after the preview read them:
   * the phase is then a new preview against them, for the person to look
   * at again.
   */
  readonly push: (options?: PushAgentEvalsOptions) => Promise<Eval | null>;
  /** `true` while a push is in flight. */
  readonly isPushing: boolean;
  /** Error from the last failed push, or `null`. */
  readonly error: Error | null;
  /** Back to the drop zone. */
  readonly reset: () => void;
}

/** The preview of `prepared` against the agent's evals as read now. */
async function previewOf(
  stigmer: Stigmer,
  agentId: string,
  name: string,
  prepared: PreparedEval,
  evalsChangedSince: boolean,
): Promise<AgentEvalsUploadPreview> {
  const head = await readEvalHead(stigmer, agentId);
  const change = evalPushChange(head, prepared.suite);
  return {
    name,
    prepared,
    head,
    change,
    removesCases: removesCases(change),
    findings: prepared.suite.findings,
    evalsChangedSince,
  };
}

/** The pick prepared as an evals/ folder, or the refusal of it. */
async function prepareEvalPick(pick: LocalPick): Promise<PreparedEval> {
  const outcome = await prepareEvalFromTree(pick.candidates, { respectGitignore: true, maxBytes: MAX_EVAL_UPLOAD_BYTES });
  if (outcome.ok) return outcome.prepared;
  switch (outcome.kind) {
    case "plugin-folder":
      throw new EvalUploadRefusal(`'${pick.name}' is a plugin: upload the evals/ folder inside it`, "plugin-folder");
    case "no-cases":
      throw new EvalUploadRefusal(`no case in '${pick.name}' loads`, "no-cases", outcome.findings);
    case "too-large":
      throw new EvalUploadRefusal(
        `'${pick.name}' is ${formatMib(outcome.selectedBytes)} of files after ignores, over the ${formatMib(outcome.maxBytes)} an evals archive may carry`,
        "too-large",
      );
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
}

/**
 * Behaviour hook that uploads an evals/ folder to an agent, saying first
 * what the push would change.
 *
 * @example
 * ```tsx
 * const upload = useUploadAgentEvals(agent.metadata.id);
 * // <input type="file" webkitdirectory multiple onChange={(e) => upload.fromFolderInput(e.target.files!)} />
 * if (upload.phase.kind === "previewed" && !upload.phase.preview.removesCases) {
 *   await upload.push();
 * }
 * ```
 */
export function useUploadAgentEvals(agentId: string): UseUploadAgentEvalsReturn {
  const stigmer = useStigmer();
  const [phase, setPhase] = useState<AgentEvalsUploadPhase>({ kind: "idle" });
  const [isPushing, setIsPushing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const prepare = useCallback(
    async (pick: () => Promise<LocalPick>, name: string, kind: LocalPick["kind"]) => {
      setPhase({ kind: "preparing", name });
      setError(null);
      try {
        const picked = await pick();
        const prepared = await prepareEvalPick(picked);
        setPhase({ kind: "previewed", preview: await previewOf(stigmer, agentId, picked.name, prepared, false) });
      } catch (caught) {
        setPhase({ kind: "refused", error: toError(caught), pick: kind });
      }
    },
    [stigmer, agentId],
  );

  const fromFolderInput = useCallback(
    (files: ArrayLike<File>) => {
      const first = files[0];
      const name = first?.webkitRelativePath.split("/")[0] || "folder";
      return prepare(async () => folderPickFromInput(files), name, "folder");
    },
    [prepare],
  );

  const fromZip = useCallback((file: File) => prepare(() => zipPick(file), file.name, "zip"), [prepare]);

  const fromDrop = useCallback(
    async (items: DataTransferItemList, files: FileList) => {
      const dropped = dropPick(items, files);
      if (dropped?.kind === "folder") return prepare(dropped.read, dropped.name, "folder");
      if (dropped?.kind === "zip") return fromZip(dropped.file);
      setPhase({
        kind: "refused",
        error: new LocalPluginError("drop an evals/ folder or a .zip of one", "empty"),
        pick: null,
      });
    },
    [prepare, fromZip],
  );

  const push = useCallback(
    async (options: PushAgentEvalsOptions = {}): Promise<Eval | null> => {
      if (phase.kind !== "previewed") {
        throw new Error("there is no previewed folder to push");
      }
      const { preview } = phase;
      if (preview.removesCases && options.removeCases !== true) {
        const refusal = new Error(
          `this push removes ${preview.change.removed.length + preview.change.removedUnlisted} of the agent's cases; confirm the removal to push it`,
        );
        setError(refusal);
        throw refusal;
      }
      setIsPushing(true);
      setError(null);
      try {
        return await stigmer.eval.push(
          create(PushEvalRequestSchema, {
            agent: agentRefOf(agentId),
            artifact: preview.prepared.archive,
            replaces: preview.head?.digest ?? "",
            force: options.force === true,
            message: options.message ?? "",
            tag: options.tag ?? "",
          }),
        );
      } catch (caught) {
        if (evalsChanged(caught)) {
          try {
            setPhase({
              kind: "previewed",
              preview: await previewOf(stigmer, agentId, preview.name, preview.prepared, true),
            });
            return null;
          } catch (reread) {
            setError(toError(reread));
            throw reread;
          }
        }
        setError(toError(caught));
        throw caught;
      } finally {
        setIsPushing(false);
      }
    },
    [phase, stigmer, agentId],
  );

  const reset = useCallback(() => {
    setPhase({ kind: "idle" });
    setError(null);
  }, []);

  return useMemo(
    () => ({ phase, fromFolderInput, fromZip, fromDrop, push, isPushing, error, reset }),
    [phase, fromFolderInput, fromZip, fromDrop, push, isPushing, error, reset],
  );
}
