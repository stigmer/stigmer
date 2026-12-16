"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Message } from "@bufbuild/protobuf";
import {
  containsRedactedSecrets,
  parseManifest,
  serializeManifest,
  SlugRenamedError,
  type AppliedManifest,
  type ManifestDocument,
} from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";

/**
 * Result of validating the edited YAML against the source resource.
 *
 * Discriminated on `status` so consumers can render exactly one of:
 * a disabled state (`empty`), an inline error (`invalid`), or the
 * apply affordance (`valid`).
 */
export type EditYamlValidation =
  | { readonly status: "empty" }
  | { readonly status: "invalid"; readonly message: string }
  | { readonly status: "valid"; readonly document: ManifestDocument };

/**
 * What applying the current content will do, resolved against live server
 * state by the lookup the apply makes (`stigmer.manifest.resolveTarget`):
 * the document's id first, then its slug. A changed slug on a document
 * that keeps its id is a rename.
 */
export type EditYamlTarget =
  /**
   * The resource is updated under `slug`. `slugKept` when the document
   * declares another slug and the kind has no rename; `visibilityKept`
   * when it declares another visibility and the kind cannot change it.
   */
  | {
      readonly action: "update";
      readonly slug: string;
      readonly slugKept: boolean;
      readonly visibilityKept: boolean;
    }
  | { readonly action: "create"; readonly slug: string }
  /**
   * The resource is updated, then renamed from `from` to `slug`;
   * `visibilityKept` as for `update`.
   */
  | {
      readonly action: "rename";
      readonly from: string;
      readonly slug: string;
      readonly visibilityKept: boolean;
    }
  /**
   * The document names `slug`, which the resource was renamed away from
   * to `currentSlug`: applying it as written is refused until
   * `metadata.slug` says `currentSlug`.
   */
  | {
      readonly action: "renamed";
      readonly slug: string;
      readonly currentSlug: string;
    }
  /** Existence lookup failed (offline, permissions) — wording degrades. */
  | { readonly action: "unknown"; readonly slug: string };

/** Options for {@link useEditResourceYaml}. */
export interface UseEditResourceYamlOptions {
  /**
   * The resource to edit, as returned by the server (e.g. from `useAgent`
   * or a list panel row). `null` while the resource is loading — the hook
   * seeds the editor when it arrives.
   */
  readonly resource: Message | null;
}

/** Return value of {@link useEditResourceYaml}. */
export interface UseEditResourceYamlReturn {
  /** Current editor content. */
  readonly yaml: string;
  /** Update the editor content (wire to the YAML editor's `onChange`). */
  readonly setYaml: (value: string) => void;
  /** `true` when the content differs from the seeded serialization. */
  readonly isDirty: boolean;
  /** Live validation of the current content. */
  readonly validation: EditYamlValidation;
  /**
   * What applying the current content will do (create, update or rename),
   * or `null` while validation fails or the existence check is in flight.
   */
  readonly target: EditYamlTarget | null;
  /** `true` when the content contains `***REDACTED***` secret markers. */
  readonly hasRedactedSecrets: boolean;
  /**
   * Apply the edited YAML. Resolves with the applied resource, or `null`
   * when the content is not currently valid (check `validation`).
   */
  readonly apply: () => Promise<AppliedManifest | null>;
  /** `true` while the apply RPC is in flight. */
  readonly isApplying: boolean;
  /** Error from the last failed apply, or `null` when healthy. */
  readonly error: Error | null;
  /** Clear the apply error (e.g. when the user edits again). */
  readonly clearError: () => void;
  /** Discard edits and reseed from the resource. */
  readonly reset: () => void;
}

// Existence checks run against live server state; wait for a typing pause.
const TARGET_CHECK_DEBOUNCE_MS = 400;

/**
 * Behavior hook for editing an existing resource as YAML and applying the
 * result — the console's kind-agnostic "Edit YAML" flow.
 *
 * Seeds the editor from {@link serializeManifest} (full fidelity minus
 * system-managed state), validates every edit against the kind's generated
 * proto schema via {@link parseManifest} (strict — unknown fields fail
 * loudly), previews what applying will do through
 * `stigmer.manifest.resolveTarget()` (the apply's own lookup, so the
 * preview and the apply agree), and applies through
 * `stigmer.manifest.apply()`, which renames a resource whose slug was
 * edited.
 *
 * Guardrails beyond the raw engine:
 * - the edited document must stay the same kind as the source resource
 *   (pasting a Skill into an Agent editor is an error, not an apply)
 * - the edited manifest must contain exactly one document
 *
 * @example
 * ```tsx
 * function EditAgentYaml({ slug }: { slug: string }) {
 *   const { agent } = useAgent("acme", slug);
 *   const edit = useEditResourceYaml({ resource: agent });
 *   return (
 *     <>
 *       <YamlEditor value={edit.yaml} onChange={edit.setYaml} />
 *       {edit.validation.status === "invalid" && <p>{edit.validation.message}</p>}
 *       <button disabled={edit.validation.status !== "valid"} onClick={edit.apply}>
 *         {edit.target?.action === "create" ? "Create" : "Apply changes"}
 *       </button>
 *     </>
 *   );
 * }
 * ```
 *
 * @see {@link EditResourceYamlDialog} for the styled component composing this hook
 * @see {@link useApplyManifest} for the paste/upload counterpart
 */
export function useEditResourceYaml({
  resource,
}: UseEditResourceYamlOptions): UseEditResourceYamlReturn {
  const stigmer = useStigmer();

  // The serialized source of truth. Recomputed when the resource changes;
  // only reseeds the editor while the user hasn't started editing.
  const seeded = useMemo(
    () => (resource ? serializeManifest(resource) : ""),
    [resource],
  );

  const [yaml, setYamlState] = useState(seeded);
  const [isDirty, setIsDirty] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [target, setTarget] = useState<EditYamlTarget | null>(null);

  useEffect(() => {
    if (!isDirty) setYamlState(seeded);
  }, [seeded, isDirty]);

  const setYaml = useCallback(
    (value: string) => {
      setYamlState(value);
      setIsDirty(value !== seeded);
    },
    [seeded],
  );

  const reset = useCallback(() => {
    setYamlState(seeded);
    setIsDirty(false);
    setError(null);
  }, [seeded]);

  const clearError = useCallback(() => setError(null), []);

  const sourceKind = useMemo(() => {
    if (!resource) return null;
    // The seeded YAML's kind is authoritative for the source resource; a
    // parse of our own serialization cannot fail.
    return seeded ? parseManifest(seeded)[0].handler.yamlKind : null;
  }, [resource, seeded]);

  const validation = useMemo<EditYamlValidation>(() => {
    if (!yaml.trim()) return { status: "empty" };

    let documents: ManifestDocument[];
    try {
      documents = parseManifest(yaml);
    } catch (err) {
      return { status: "invalid", message: toError(err).message };
    }

    if (documents.length > 1) {
      return {
        status: "invalid",
        message:
          "This editor applies a single resource. Remove the extra " +
          "documents, or use Apply YAML in the Library for multi-document manifests.",
      };
    }

    const document = documents[0];
    if (sourceKind !== null && document.handler.yamlKind !== sourceKind) {
      return {
        status: "invalid",
        message:
          `The document's kind changed from ${sourceKind} to ` +
          `${document.handler.yamlKind}. To apply a different resource kind, ` +
          "use Apply YAML in the Library instead.",
      };
    }

    return { status: "valid", document };
  }, [yaml, sourceKind]);

  // Resolve what applying will do against live state whenever the content
  // becomes valid, debounced across keystrokes and cancellation-safe.
  const checkSeq = useRef(0);
  useEffect(() => {
    if (validation.status !== "valid") {
      setTarget(null);
      return;
    }

    const { document } = validation;
    const seq = ++checkSeq.current;
    setTarget(null);

    const timer = setTimeout(async () => {
      let next: EditYamlTarget;
      try {
        const resolved = await stigmer.manifest.resolveTarget(document);
        switch (resolved.action) {
          case "create":
            next = { action: "create", slug: resolved.slug };
            break;
          case "update":
            next = {
              action: "update",
              slug: resolved.slug,
              slugKept: resolved.slugKept,
              visibilityKept: resolved.visibilityKept,
            };
            break;
          case "rename":
            next = {
              action: "rename",
              from: resolved.from,
              slug: resolved.slug,
              visibilityKept: resolved.visibilityKept,
            };
            break;
          /* v8 ignore next -- @preserve: the exhaustiveness guard over ManifestTarget; resolveTarget answers only the arms above */
          default: {
            const unhandled: never = resolved;
            throw new Error(`unhandled target ${String(unhandled)}`);
          }
        }
      } catch (err) {
        // A renamed-away slug is the one lookup failure the preview can
        // name exactly; every other failure (offline, no permission)
        // degrades to create-or-update.
        next =
          err instanceof SlugRenamedError
            ? { action: "renamed", slug: err.slug, currentSlug: err.currentSlug }
            : { action: "unknown", slug: document.slug };
      }
      if (checkSeq.current === seq) {
        setTarget(next);
      }
    }, TARGET_CHECK_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [validation, stigmer]);

  const apply = useCallback(async (): Promise<AppliedManifest | null> => {
    if (validation.status !== "valid") return null;

    setIsApplying(true);
    setError(null);
    try {
      const applied = await stigmer.manifest.apply(validation.document);
      setIsDirty(false);
      return applied;
    } catch (err) {
      setError(toError(err));
      throw err;
    } finally {
      setIsApplying(false);
    }
  }, [validation, stigmer]);

  const hasRedactedSecrets = useMemo(
    () => containsRedactedSecrets(yaml),
    [yaml],
  );

  return useMemo(
    () => ({
      yaml,
      setYaml,
      isDirty,
      validation,
      target,
      hasRedactedSecrets,
      apply,
      isApplying,
      error,
      clearError,
      reset,
    }),
    [
      yaml,
      setYaml,
      isDirty,
      validation,
      target,
      hasRedactedSecrets,
      apply,
      isApplying,
      error,
      clearError,
      reset,
    ],
  );
}
