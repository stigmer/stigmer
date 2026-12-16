"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  containsRedactedSecrets,
  parseManifest,
  SlugRenamedError,
  type AppliedManifest,
  type ManifestDocument,
} from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { findOrgByRef, useKnownOrgs } from "../organization/OrgProvider.js";
import { toError } from "@stigmer/react-core/internal";

/** Per-document apply lifecycle within one manifest. */
export type ManifestEntryStatus =
  | "pending"
  | "applying"
  | "applied"
  | "failed"
  /** A prior document failed; this one was not attempted. */
  | "skipped";

/** One document of the manifest, with its preview and apply state. */
export interface ManifestPreviewEntry {
  /** The parsed document (kind handler, message, name/slug/org). */
  readonly document: ManifestDocument;
  /**
   * What applying will do, resolved against live server state by the
   * apply's own lookup (`stigmer.manifest.resolveTarget`): a document that
   * carries an id and a new slug renames. `"renamed"` when the document
   * names a slug the resource was renamed away from, so applying it as
   * written is refused; `"unknown"` when the lookup failed for another
   * reason and the preview cannot tell.
   */
  readonly action: "create" | "update" | "rename" | "renamed" | "unknown";
  /**
   * The slug the resource has now, present only when `action` is
   * `"renamed"`: the document's slug was renamed to this one, and
   * `metadata.slug` must say it before the document applies.
   */
  readonly currentSlug?: string;
  /**
   * `true` when the document declares another slug and its kind has no
   * rename: the resource keeps its slug.
   */
  readonly slugKept: boolean;
  /**
   * `true` when the document declares another visibility and its kind
   * cannot change it: the resource keeps its visibility.
   */
  readonly visibilityKept: boolean;
  /** Apply lifecycle status. */
  readonly status: ManifestEntryStatus;
  /** The applied resource, present when `status` is `"applied"`. */
  readonly result?: AppliedManifest;
  /** User-facing failure message, present when `status` is `"failed"`. */
  readonly errorMessage?: string;
}

/** Return value of {@link useApplyManifest}. */
export interface UseApplyManifestReturn {
  /** Current manifest text (paste target). */
  readonly content: string;
  /** Update the manifest text. Re-validates (debounced). */
  readonly setContent: (value: string) => void;
  /** Read a `.yaml`/`.yml`/`.json` file into `content`. */
  readonly readFile: (file: File) => Promise<void>;
  /**
   * Validated per-document preview in dependency apply order, or `null`
   * while the content is empty or invalid.
   */
  readonly entries: readonly ManifestPreviewEntry[] | null;
  /** Validation error for the current content, or `null` when valid. */
  readonly validationError: string | null;
  /** `true` while the (debounced) validation + existence checks run. */
  readonly isValidating: boolean;
  /** `true` when the content contains `***REDACTED***` secret markers. */
  readonly hasRedactedSecrets: boolean;
  /**
   * Apply all documents sequentially in dependency order. Entries update
   * live. Stops at the first failure (later entries become `"skipped"`).
   * Resolves to the final per-document entries with terminal statuses —
   * the caller derives full success (`every applied`) and the applied
   * subset (for a list refresh) without re-reading React state, which is
   * still stale in the calling closure. Empty when there was nothing to
   * apply.
   */
  readonly applyAll: () => Promise<readonly ManifestPreviewEntry[]>;
  /** `true` while applies are in flight. */
  readonly isApplying: boolean;
  /** Clear all state (content, preview, errors). */
  readonly reset: () => void;
}

// Validation parses + resolves existence server-side; wait for a typing pause.
const VALIDATE_DEBOUNCE_MS = 500;

/**
 * Headless "apply a YAML manifest" flow for any registry-supported kind —
 * the console counterpart of `stigmer apply -f`.
 *
 * Orchestrates: paste or upload → strict parse against generated proto
 * schemas ({@link parseManifest}) → per-document create, update or rename preview
 * (server existence check) → sequential apply in dependency order with
 * live per-document status.
 *
 * Accepts multi-document manifests (`---` separators) and JSON content
 * (YAML is a superset). The target `org` is injected into documents that
 * omit `metadata.org`; documents naming a *different* org are honored and
 * apply there (matching `stigmer apply` semantics — the org-mismatch
 * warning surfaces on the parsed document).
 *
 * @param org - Target organization id (a slug is also accepted) for `metadata.org` injection.
 *
 * @example
 * ```tsx
 * function ApplyManifestPanel() {
 *   const manifest = useApplyManifest("acme");
 *   return (
 *     <>
 *       <textarea value={manifest.content} onChange={(e) => manifest.setContent(e.target.value)} />
 *       <ul>{manifest.entries?.map((e) => <li key={e.document.slug}>{e.action} {e.document.slug}</li>)}</ul>
 *       <button onClick={manifest.applyAll} disabled={!manifest.entries}>Apply</button>
 *     </>
 *   );
 * }
 * ```
 *
 * @see {@link ApplyManifestDialog} for the styled component composing this hook
 * @see {@link useEditResourceYaml} for the edit-in-place counterpart
 */
export function useApplyManifest(org: string): UseApplyManifestReturn {
  const stigmer = useStigmer();

  const [content, setContentState] = useState("");
  const [entries, setEntries] = useState<readonly ManifestPreviewEntry[] | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  const orgRef = useRef(org);
  orgRef.current = org;
  // The target's other name (its slug for an id, its id for a slug), when
  // the person is a member or has it open: a document naming it either way
  // applies quietly, and one naming another organization either way warns.
  const known = findOrgByRef(useKnownOrgs() ?? [], org)?.metadata;
  const orgNamesRef = useRef<readonly string[]>([]);
  orgNamesRef.current = known === undefined ? [] : [known.id, known.slug].filter((name) => name !== "");

  const setContent = useCallback((value: string) => {
    setContentState(value);
  }, []);

  const readFile = useCallback(async (file: File) => {
    let text: string;
    try {
      text = await file.text();
    } catch {
      setContentState("");
      setEntries(null);
      setValidationError(`Failed to read ${file.name}.`);
      return;
    }
    setContentState(text);
  }, []);

  const reset = useCallback(() => {
    setContentState("");
    setEntries(null);
    setValidationError(null);
    setIsValidating(false);
    setIsApplying(false);
  }, []);

  // Debounced validation + existence resolution, cancellation-safe. Applies
  // freeze the preview: entries carry live statuses the validator must not
  // clobber mid-run.
  const validateSeq = useRef(0);
  useEffect(() => {
    if (isApplying) return;

    const seq = ++validateSeq.current;

    if (!content.trim()) {
      setEntries(null);
      setValidationError(null);
      setIsValidating(false);
      return;
    }

    setIsValidating(true);

    const timer = setTimeout(async () => {
      let documents: ManifestDocument[];
      try {
        documents = parseManifest(content, { org: orgRef.current, orgNames: orgNamesRef.current });
      } catch (err) {
        if (validateSeq.current === seq) {
          setEntries(null);
          setValidationError(toError(err).message);
          setIsValidating(false);
        }
        return;
      }

      const resolved = await Promise.all(
        documents.map(async (document): Promise<ManifestPreviewEntry> => {
          let target: Pick<
            ManifestPreviewEntry,
            "action" | "currentSlug" | "slugKept" | "visibilityKept"
          >;
          try {
            const resolved = await stigmer.manifest.resolveTarget(document);
            target = {
              action: resolved.action,
              slugKept: resolved.action === "update" && resolved.slugKept,
              visibilityKept: resolved.action !== "create" && resolved.visibilityKept,
            };
          } catch (err) {
            // A renamed-away slug is the one lookup failure the preview
            // can name exactly; every other failure (offline, no
            // permission) degrades to create-or-update.
            target =
              err instanceof SlugRenamedError
                ? {
                    action: "renamed",
                    currentSlug: err.currentSlug,
                    slugKept: false,
                    visibilityKept: false,
                  }
                : { action: "unknown", slugKept: false, visibilityKept: false };
          }
          return { document, ...target, status: "pending" };
        }),
      );

      if (validateSeq.current === seq) {
        setEntries(resolved);
        setValidationError(null);
        setIsValidating(false);
      }
    }, VALIDATE_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [content, stigmer, isApplying]);

  const applyAll = useCallback(async (): Promise<readonly ManifestPreviewEntry[]> => {
    if (!entries || entries.length === 0) return [];

    // Invalidate any in-flight validation so it cannot clobber apply statuses.
    validateSeq.current++;
    setIsApplying(true);

    // Local working copy — React state is updated per transition so the
    // dialog renders progress live.
    const working = entries.map((entry): ManifestPreviewEntry => ({ ...entry, status: "pending" }));
    const commit = () => setEntries([...working]);

    let stopped = false;

    for (let i = 0; i < working.length; i++) {
      if (stopped) {
        working[i] = { ...working[i], status: "skipped" };
        continue;
      }

      working[i] = { ...working[i], status: "applying" };
      commit();

      try {
        const result = await stigmer.manifest.apply(working[i].document);
        working[i] = { ...working[i], status: "applied", result };
      } catch (err) {
        working[i] = {
          ...working[i],
          status: "failed",
          errorMessage: toError(err).message,
        };
        stopped = true;
      }
      commit();
    }

    commit();
    setIsApplying(false);
    return working;
  }, [entries, stigmer]);

  const hasRedactedSecrets = useMemo(
    () => containsRedactedSecrets(content),
    [content],
  );

  return useMemo(
    () => ({
      content,
      setContent,
      readFile,
      entries,
      validationError,
      isValidating,
      hasRedactedSecrets,
      applyAll,
      isApplying,
      reset,
    }),
    [
      content,
      setContent,
      readFile,
      entries,
      validationError,
      isValidating,
      hasRedactedSecrets,
      applyAll,
      isApplying,
      reset,
    ],
  );
}
