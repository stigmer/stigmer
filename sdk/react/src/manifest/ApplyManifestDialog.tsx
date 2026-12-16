"use client";

import { useCallback, useEffect, useRef } from "react";
import { cn } from "@stigmer/design-tokens";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { Notice } from "../internal/surface/Notice.js";
import { Tag } from "../internal/surface/Tag.js";
import type { StatusPhase } from "../resource-workbench/types.js";
import { StatusBadge } from "../status/StatusBadge.js";
import { toast } from "../feedback/toast.js";
import { keptChangeSentences, renamedSlugSentence } from "./keptChanges.js";
import { RedactedSecretsNotice } from "./RedactedSecretsNotice.js";
import {
  useApplyManifest,
  type ManifestPreviewEntry,
} from "./useApplyManifest.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { YamlEditor } from "./YamlEditor.js";
import { Button } from "../button/Button.js";
import { FieldError, HiddenFileInput } from "../internal/form/index.js";


/** Props for {@link ApplyManifestDialog}. */
export interface ApplyManifestDialogProps {
  /** Whether the dialog is open. */
  readonly open: boolean;
  /** Called when the dialog should open or close. */
  readonly onOpenChange: (open: boolean) => void;
  /** Target organization (its id) for documents that omit `metadata.org`. */
  readonly org: string;
  /**
   * Called when the dialog closes after at least one document applied,
   * with the applied entries in apply order — on full success, and also
   * when the operator dismisses the dialog after a partial apply (some
   * documents applied, a later one failed). Use it to refresh a list so
   * the newly applied resources appear without a reload. It never fires
   * when nothing applied, and fires once per close. Mirrors
   * {@link EditResourceYamlDialog}'s `onApplied`.
   */
  readonly onApplied?: (applied: readonly ManifestPreviewEntry[]) => void;
}

/**
 * Modal dialog for applying a Stigmer resource manifest — paste YAML or
 * upload a file, review what will change, and apply. The console
 * counterpart of `stigmer apply -f`, for every supported resource kind.
 *
 * Steps:
 * 1. Paste manifest YAML (or JSON) into the editor, or pick a file
 * 2. Each document is validated against its kind's generated proto schema
 *    and previewed with a create, update or rename badge resolved from
 *    server state by the apply's own lookup
 * 3. Apply runs the documents sequentially in dependency order with live
 *    per-document status; a failure stops the run and renders inline
 *
 * Multi-document manifests (`---` separators) are supported. Documents
 * that omit `metadata.org` are applied to the active org; documents naming
 * a different org are honored with a warning (matching `stigmer apply`).
 *
 * Uses the native `<dialog>` element for built-in focus trapping, Escape
 * key handling, and backdrop — consistent with {@link ConfirmDialog}.
 *
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * function ApplyButton({ onApplied }: { onApplied: () => void }) {
 *   const [open, setOpen] = useState(false);
 *   return (
 *     <>
 *       <button onClick={() => setOpen(true)}>Apply YAML</button>
 *       <ApplyManifestDialog open={open} onOpenChange={setOpen} org="acme" onApplied={onApplied} />
 *     </>
 *   );
 * }
 * ```
 */
export function ApplyManifestDialog({
  open,
  onOpenChange,
  org,
  onApplied,
}: ApplyManifestDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const manifest = useApplyManifest(org);
  const { reset } = manifest;

  // Start each session clean.
  useEffect(() => {
    if (open) {
      reset();
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [open, reset]);

  // Close the dialog and, if any document applied this session, refresh
  // the caller's list. This is the dismiss-after-partial path: some
  // documents applied before a later one failed, and the operator closes
  // the dialog rather than retrying — those applied resources must still
  // appear. The full-success path in `handleApply` fires `onApplied`
  // itself (it holds the fresh applied list), so it never routes here.
  const closeAndMaybeRefresh = useCallback(() => {
    onOpenChange(false);
    const applied = (manifest.entries ?? []).filter(
      (e) => e.status === "applied",
    );
    if (applied.length > 0) onApplied?.(applied);
  }, [onOpenChange, manifest.entries, onApplied]);

  // Escape/cancel routes through the same dismiss-after-partial path as the
  // Close button, via the shell's single close-intent callback.
  const handleShellOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) closeAndMaybeRefresh();
    },
    [closeAndMaybeRefresh],
  );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) manifest.readFile(file);
    },
    [manifest],
  );

  const handleApply = useCallback(async () => {
    const results = await manifest.applyAll();
    const applied = results.filter((e) => e.status === "applied");
    const allApplied = results.length > 0 && applied.length === results.length;
    if (allApplied) {
      toast.success(
        applied.length === 1
          ? "Resource applied"
          : `${applied.length} resources applied`,
      );
      onOpenChange(false);
      onApplied?.(applied);
    }
    // On partial/total failure the dialog stays open — per-entry status
    // shows what applied and what failed. Any entries that DID apply
    // still refresh the caller's list when the dialog is dismissed
    // (closeAndMaybeRefresh), so successful writes are never hidden.
  }, [manifest, onOpenChange, onApplied]);

  const canApply =
    manifest.entries !== null &&
    manifest.entries.length > 0 &&
    !manifest.isValidating &&
    !manifest.isApplying;

  return (
    <DialogShell open={open} onOpenChange={handleShellOpenChange} width="3xl">
      <DialogHeader
        title="Apply YAML"
        description="Paste a resource manifest or upload a file. Resources are created when new and updated when they already exist."
        onClose={closeAndMaybeRefresh}
        closeDisabled={manifest.isApplying}
      />
      <DialogBody>

        {/* File picker: the kit's button opens the system's picker. */}
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
          <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
            Choose a file
          </Button>
          <span className="stg:text-xs stg:text-muted-foreground">A .yaml, .yml or .json file, or paste it below.</span>
        </div>
        <HiddenFileInput
          ref={fileInputRef}
          accept=".yaml,.yml,.json"
          onChange={handleFileChange}
          aria-label="Select manifest file"
        />

        {/* Manifest editor */}
        {/* CodeMirror loads when the editor first renders, so only once the dialog opens. */}
        <YamlEditor
          value={manifest.content}
          onChange={manifest.setContent}
          className="stg:h-56"
        />

        {manifest.hasRedactedSecrets && <RedactedSecretsNotice />}

        {/* Validation error */}
        {manifest.validationError && (
          <Notice tone="failed" headline={manifest.validationError} />
        )}

        {/* Per-document preview */}
        {manifest.entries && manifest.entries.length > 0 && (
          <ul className={cn(UNSTYLED_LIST, "stg:flex stg:max-h-48 stg:flex-col stg:gap-2 stg:overflow-y-auto")} aria-label="Resources to apply">
            {manifest.entries.map((entry, index) => (
              <PreviewRow key={`${entry.document.handler.yamlKind}/${entry.document.org}/${entry.document.slug}/${index}`} entry={entry} />
            ))}
          </ul>
        )}

      </DialogBody>
      <DialogFooter
        leading={
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground" aria-live="polite">
            {manifest.isValidating ? "Validating…" : ""}
          </p>
        }
      >
        <Button variant="ghost" onClick={closeAndMaybeRefresh} disabled={manifest.isApplying}>
          Cancel
        </Button>
        <Button onClick={handleApply} disabled={!canApply}>
          {manifest.isApplying
            ? "Applying…"
            : applyLabel(manifest.entries?.length ?? 0)}
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}

function applyLabel(count: number): string {
  if (count <= 1) return "Apply";
  return `Apply ${count} resources`;
}

// ---------------------------------------------------------------------------
// Per-document preview row
// ---------------------------------------------------------------------------

function PreviewRow({ entry }: { readonly entry: ManifestPreviewEntry }) {
  const slugForOrg = useOrgSlugForId();
  const kept = keptChangeSentences(entry.document.handler.displayName, entry);
  return (
    <li className="stg:rounded-md stg:border stg:border-border stg:bg-card stg:px-3 stg:py-2">
      <div className="stg:flex stg:items-center stg:gap-2">
        <Tag>{entry.document.handler.displayName}</Tag>
        <span className="stg:text-sm stg:font-medium stg:text-foreground">
          {entry.document.name}
        </span>
        <ActionBadge entry={entry} />
        <span className="stg:ml-auto stg:text-xs stg:text-muted-foreground">
          {slugForOrg(entry.document.org)}
        </span>
      </div>
      {entry.document.warning && (
        <p className="stg:mt-1 stg:text-xs stg:text-muted-foreground">{entry.document.warning}</p>
      )}
      {kept.length > 0 && (
        <p className="stg:mt-1 stg:text-xs stg:text-muted-foreground">{kept.join(" ")}</p>
      )}
      {entry.status === "pending" && entry.action === "renamed" && entry.currentSlug && (
        <p className="stg:mt-1 stg:text-xs stg:text-muted-foreground">
          {renamedSlugSentence(entry.document.slug, entry.currentSlug)}
        </p>
      )}
      {entry.status === "failed" && entry.errorMessage && (
        <FieldError className="stg:mt-1">
          {entry.errorMessage}
        </FieldError>
      )}
    </li>
  );
}

function ActionBadge({ entry }: { readonly entry: ManifestPreviewEntry }) {
  return <StatusBadge phase={ENTRY_PHASES[entry.status]} label={badgeLabel(entry)} />;
}

/** The status pill's phase for each document's apply state. */
const ENTRY_PHASES: Readonly<Record<ManifestPreviewEntry["status"], StatusPhase>> = {
  pending: "pending",
  applying: "running",
  applied: "ready",
  failed: "failed",
  skipped: "disabled",
};

function badgeLabel(entry: ManifestPreviewEntry): string {
  switch (entry.status) {
    case "applying":
      return "Applying…";
    case "applied":
      return "Applied";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    case "pending":
      switch (entry.action) {
        case "create":
          return "Will create";
        case "update":
          return "Will update";
        case "rename":
          return "Will rename";
        case "renamed":
          return "Renamed";
        case "unknown":
          return "Create or update";
        /* v8 ignore next -- @preserve: the exhaustiveness guard over the preview's actions; the hook answers only the arms above */
        default: {
          const unhandled: never = entry.action;
          return String(unhandled);
        }
      }
  }
}
