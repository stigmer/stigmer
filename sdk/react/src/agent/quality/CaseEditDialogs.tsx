"use client";

/**
 * The pop-ups that change an agent's own cases, from Quality's Cases:
 *
 * - Add a case: the three ways, side by side. Write one (its tools are
 *   off; a question that needs them is made from an answer), from an
 *   answer that went wrong (Needs a look), from files in git (download,
 *   change, upload, or `stigmer push eval`, its command a region the
 *   keyboard reaches and scrolls when a long slug runs past a phone's
 *   width).
 * - Write a case: what someone asks, what a good answer does, what it must
 *   not do (optional), the name it is saved as (renamable). Saved with the
 *   agent as a new version of its evals (`useWriteEvalCase`), and Save and
 *   run it starts a run of just it.
 * - Upload a folder: a folder or a zip becomes the preview of the push
 *   (`useUploadAgentEvals`): what it adds, keeps and removes. Nothing
 *   changes until it is confirmed, and a push that removes cases names
 *   them and offers Download first.
 * - History: every version of the evals, newest first, each downloadable
 *   (`useAgentEvalVersions`, `useDownloadAgentEvals`).
 *
 * Pinned by `__tests__/CasesRoom.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useRef, useState } from "react";
import { Play } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Button } from "../../button/Button.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { Field, FieldError, HiddenFileInput, TextArea, TextInput } from "../../internal/form/index.js";
import { useAgentEvalVersions } from "../../eval/useAgentEvalVersions.js";
import { useDownloadAgentEvals } from "../../eval/useDownloadAgentEvals.js";
import { useUploadAgentEvals } from "../../eval/useUploadAgentEvals.js";
import { suggestWrittenCaseName, useWriteEvalCase } from "../../eval/useWriteEvalCase.js";
import { utcDayOf } from "../../score/quality-view.js";
import { MAX_SENTENCE } from "../../score/test-case-view.js";
import { QualityDialog } from "./QualityDialog.js";
import { plural } from "./quality-words.js";
import { caseChangeMessageOf, historyWordsOf } from "./case-words.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { SCROLL_REGION_FOCUS, scrollRegion } from "../../internal/scroll-region.js";
import { cn } from "@stigmer/design-tokens";

const PANEL = "stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:border-border stg:p-4";

/** Props for {@link AddCaseDialog}. */
export interface AddCaseDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agentSlug: string;
  readonly ownCount: number;
  readonly onWrite: () => void;
  /** Opens Needs a look; the way from an answer says where to find one when omitted. */
  readonly onFromAnswer?: () => void;
  readonly onUpload: () => void;
  /** Downloads the agent's cases as a folder; offered only while it has cases of its own, and never when omitted. */
  readonly onDownload?: () => void;
}

/** Add a case: the three ways (the module header). */
export function AddCaseDialog(props: AddCaseDialogProps) {
  return (
    <QualityDialog open={props.open} onClose={props.onClose} title="Add a case" bodyLabel="The ways to add a case" width="4xl">
      <AddCaseWays {...props} />
    </QualityDialog>
  );
}

/** The three ways to add a case, as the dialog and an editor's empty Cases both show them. */
export function AddCaseWays({
  agentSlug,
  ownCount,
  onWrite,
  onFromAnswer,
  onUpload,
  onDownload,
}: Omit<AddCaseDialogProps, "open" | "onClose">) {
  return (
    <div className="stg:grid stg:grid-cols-1 stg:gap-3 stg:md:grid-cols-3">
      <div className={PANEL}>
        <h3 className="stg:m-0 stg:text-sm stg:font-medium">Write one</h3>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          Type the question and what a good answer does. Its tools are off; for a question that needs them, make it from an answer.
        </p>
        <div className="stg:mt-auto">
          <Button size="sm" onClick={onWrite}>
            Write a case
          </Button>
        </div>
      </div>
      <div className={PANEL}>
        <h3 className="stg:m-0 stg:text-sm stg:font-medium">From an answer that went wrong</h3>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          Pick the answer and say what a good one does. Stigmer keeps the question, its files and the turns before it.
        </p>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Saved with this agent, in Stigmer. Each save is a new version, in its history.
        </p>
        {onFromAnswer !== undefined ? (
          <div className="stg:mt-auto">
            <Button variant="outline" size="sm" onClick={onFromAnswer}>
              See what needs a look
            </Button>
          </div>
        ) : (
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Under an answer in a conversation, press Make a case.</p>
        )}
      </div>
      <div className={PANEL}>
        <h3 className="stg:m-0 stg:text-sm stg:font-medium">From files in git</h3>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          For teams that keep cases as files. The folder becomes this agent&apos;s cases, so: download it, change it, upload it.
        </p>
        {ownCount > 0 && onDownload !== undefined && (
          <button
            type="button"
            onClick={onDownload}
            className="stg:self-start stg:text-sm stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
          >
            Download the folder
          </button>
        )}
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Or push it from git:</p>
        <code
          {...scrollRegion("Eval push command")}
          className={cn(
            "stg:block stg:max-w-full stg:overflow-x-auto stg:whitespace-pre stg:rounded stg:bg-muted stg:px-2 stg:py-1.5 stg:font-mono stg:text-xs",
            SCROLL_REGION_FOCUS,
          )}
        >
          stigmer push eval ./evals --agent {agentSlug}
        </code>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">Upload says first if it would drop a case added here since.</p>
        <div className="stg:mt-auto">
          <Button variant="outline" size="sm" onClick={onUpload}>
            Upload a folder
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Props for {@link WriteCaseDialog}. */
export interface WriteCaseDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agentId: string;
  /** Says a case was saved, and whether to run it now. */
  readonly onSaved: (caseName: string, runNow: boolean) => void;
}

/** Write a case (the module header). */
export function WriteCaseDialog({ open, onClose, agentId, onSaved }: WriteCaseDialogProps) {
  const writer = useWriteEvalCase(agentId);
  const [prompt, setPrompt] = useState("");
  const [pass, setPass] = useState("");
  const [fail, setFail] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const shownName = name ?? suggestWrittenCaseName(prompt);
  const ready = prompt.trim() !== "" && pass.trim() !== "";

  const close = () => {
    setPrompt("");
    setPass("");
    setFail("");
    setName(null);
    setRenaming(false);
    writer.clearError();
    onClose();
  };

  const save = async (runNow: boolean): Promise<void> => {
    try {
      const written = await writer.write({
        prompt: prompt.trim(),
        passWhen: pass.trim(),
        failWhen: fail.trim(),
        caseName: name ?? undefined,
        message: caseChangeMessageOf({ act: "wrote", caseName: shownName }),
      });
      onSaved(written.caseName, runNow);
      close();
    } catch {
      // The hook keeps the error; it shows under the form.
    }
  };

  return (
    <QualityDialog
      open={open}
      onClose={close}
      title="Write a case"
      description="One question for this agent, and what a good answer does."
      bodyLabel="The case"
      width="2xl"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={close}>
            Cancel
          </Button>
          <Button variant="outline" size="sm" disabled={!ready || writer.isWriting} onClick={() => void save(false)}>
            Save the case
          </Button>
          <Button size="sm" disabled={!ready || writer.isWriting} onClick={() => void save(true)}>
            <Play aria-hidden className="stg:size-3.5" />
            Save and run it
          </Button>
        </>
      }
    >
      <div className="stg:flex stg:flex-col stg:gap-4">
        <Field label="What someone asks" hint="The case asks this, as a person would.">
          <TextArea rows={3} required value={prompt} onChange={(event) => setPrompt(event.target.value)} />
        </Field>
        <Field label="What a good answer does" hint="An AI judge reads the final answer against this. One sentence is enough.">
          <TextArea rows={2} required maxLength={MAX_SENTENCE} value={pass} onChange={(event) => setPass(event.target.value)} />
        </Field>
        <Field label="What it must not do" optional>
          <TextArea
            rows={2}
            maxLength={MAX_SENTENCE}
            value={fail}
            placeholder="For example: posts an entry without asking."
            onChange={(event) => setFail(event.target.value)}
          />
        </Field>
        {renaming ? (
          <Field label="Its name" hint="Lowercase words joined by dashes, as its folder is named.">
            <TextInput value={shownName} onChange={(event) => setName(event.target.value)} />
          </Field>
        ) : (
          prompt.trim() !== "" && (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              Saved as <span className="stg:font-mono">{shownName}</span>.{" "}
              <button
                type="button"
                onClick={() => setRenaming(true)}
                className="stg:text-xs stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Rename
              </button>
            </p>
          )
        )}
        <p className="stg:m-0 stg:rounded-md stg:bg-muted stg:px-3 stg:py-2 stg:text-sm">
          <span className="stg:font-medium">Its tools are off in a case written here.</span>{" "}
          <span className="stg:text-muted-foreground">
            If the question needs them, ask it in a conversation and make the case from that answer: the tools&apos; answers come with it.
          </span>
        </p>
        {writer.error !== null && <FieldError>{writer.error.message}</FieldError>}
      </div>
    </QualityDialog>
  );
}

/** Props for {@link UploadCasesDialog}. */
export interface UploadCasesDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agentId: string;
  readonly onUploaded: () => void;
}

/** A list of case names, cut after a few: "a, b, c, and 4 more". */
function namesOf(names: readonly string[], extra = 0, show = 4): string {
  const shown = names.slice(0, show).join(", ");
  const rest = names.length - Math.min(names.length, show) + extra;
  return rest > 0 ? `${shown}${shown === "" ? "" : ", and "}${rest} more` : shown;
}

/** Upload a folder (the module header). */
export function UploadCasesDialog({ open, onClose, agentId, onUploaded }: UploadCasesDialogProps) {
  const upload = useUploadAgentEvals(agentId);
  const downloader = useDownloadAgentEvals(agentId);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const zipRef = useRef<HTMLInputElement | null>(null);
  const phase = upload.phase;

  const close = () => {
    upload.reset();
    onClose();
  };

  const push = async (removeCases: boolean): Promise<void> => {
    try {
      const pushed = await upload.push({ removeCases });
      if (pushed !== null) {
        onUploaded();
        close();
      }
    } catch {
      // The hook keeps the error; it shows in the pop-up.
    }
  };

  const preview = phase.kind === "previewed" ? phase.preview : null;
  const removed = preview === null ? 0 : preview.change.removed.length + preview.change.removedUnlisted;
  const kept = preview === null ? 0 : Math.max(0, preview.change.holds - preview.change.added.length);

  return (
    <QualityDialog
      open={open}
      onClose={close}
      title="Upload a folder"
      description="Its cases become the folder's. Nothing changes until you confirm."
      bodyLabel="The folder to upload"
      width="xl"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={close}>
            Cancel
          </Button>
          {preview !== null && removed > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={downloader.isDownloading}
              onClick={() => void downloader.download().catch(() => undefined)}
            >
              Download first
            </Button>
          )}
          {preview !== null && (
            <Button size="sm" disabled={upload.isPushing} onClick={() => void push(preview.removesCases)}>
              {upload.isPushing ? "Uploading\u2026" : removed > 0 ? `Upload and remove ${removed}` : "Upload"}
            </Button>
          )}
        </>
      }
    >
      <div className="stg:flex stg:flex-col stg:gap-3">
        {preview === null ? (
          <div className="stg:flex stg:flex-col stg:items-start stg:gap-2 stg:rounded-lg stg:border stg:border-dashed stg:border-border stg:p-4">
            <p className="stg:m-0 stg:text-sm">
              {phase.kind === "preparing" ? `Reading ${phase.name}\u2026` : "Pick an evals folder, or its .zip."}
            </p>
            <div className="stg:flex stg:flex-wrap stg:gap-2">
              <Button variant="outline" size="sm" disabled={phase.kind === "preparing"} onClick={() => folderRef.current?.click()}>
                Pick a folder
              </Button>
              <Button variant="outline" size="sm" disabled={phase.kind === "preparing"} onClick={() => zipRef.current?.click()}>
                Pick a .zip
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="stg:flex stg:flex-col stg:rounded-lg stg:border stg:border-border stg:px-4 stg:py-2.5">
              <span className="stg:text-sm stg:font-medium">{preview.name}</span>
              <span className="stg:text-xs stg:text-muted-foreground">{`${plural(preview.change.holds, "case")} \u00b7 from your computer`}</span>
            </div>
            <div className="stg:flex stg:flex-col stg:gap-1 stg:text-sm">
              {preview.change.added.length > 0 && (
                <p className="stg:m-0">
                  <span className="stg:font-medium">Adds</span> {namesOf(preview.change.added)}
                </p>
              )}
              {kept > 0 && preview.change.exists && (
                <p className="stg:m-0">
                  <span className="stg:font-medium">Keeps</span> {plural(kept, "case")}
                </p>
              )}
              {removed > 0 && (
                <p className="stg:m-0">
                  <span className="stg:font-medium stg:text-status-failed">Removes</span>{" "}
                  {namesOf(preview.change.removed, preview.change.removedUnlisted, 3)}.
                </p>
              )}
            </div>
            {removed > 0 && (
              <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
                Download first to keep them, then add your change and upload that. A removed case stays in the history.
              </p>
            )}
            {preview.evalsChangedSince && (
              <p role="status" className="stg:m-0 stg:text-sm">
                Someone changed this agent&apos;s cases while you looked. This is what the upload changes now.
              </p>
            )}
            {preview.findings.length > 0 && (
              <ul className="stg:m-0 stg:flex stg:list-disc stg:flex-col stg:gap-0.5 stg:pl-5 stg:text-xs stg:text-muted-foreground">
                {preview.findings.slice(0, 5).map((finding) => (
                  <li key={`${finding.path}:${finding.message}`}>{finding.message}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {phase.kind === "refused" && <ErrorMessage error={phase.error} />}
        {upload.error !== null && <ErrorMessage error={upload.error} />}
        {downloader.error !== null && <ErrorMessage error={downloader.error} />}
        {/* `webkitdirectory` is not in React's attribute types, so it is set on the element. */}
        <HiddenFileInput
          ref={(element) => {
            folderRef.current = element;
            element?.setAttribute("webkitdirectory", "");
          }}
          multiple
          onChange={(event) => {
            const { files } = event.target;
            if (files && files.length > 0) void upload.fromFolderInput(files);
            event.target.value = "";
          }}
          data-testid="evals-folder-input"
        />
        <HiddenFileInput
          ref={zipRef}
          accept=".zip"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload.fromZip(file);
            event.target.value = "";
          }}
          data-testid="evals-zip-input"
        />
      </div>
    </QualityDialog>
  );
}

/** Props for {@link CasesHistoryDialog}. */
export interface CasesHistoryDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agentId: string;
}

/** History of the evals (the module header). */
export function CasesHistoryDialog({ open, onClose, agentId }: CasesHistoryDialogProps) {
  const history = useAgentEvalVersions(open ? agentId : "");
  const downloader = useDownloadAgentEvals(agentId);
  const count = history.entries.length;
  return (
    <QualityDialog
      open={open}
      onClose={onClose}
      title="History of its evals"
      description="Each change is a version. Runs record which version they ran."
      bodyLabel="The versions of its evals"
      width="xl"
    >
      {history.isLoading ? (
        <div className="stg:h-3 stg:w-1/2 stg:animate-pulse stg:rounded stg:bg-muted" />
      ) : history.error !== null ? (
        <ErrorMessage error={history.error} retry={history.refetch} />
      ) : history.isEmpty ? (
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No version yet.</p>
      ) : (
        <div className="stg:flex stg:flex-col stg:gap-3">
          <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border")}>
            {history.entries.map((entry, index) => {
              const at = entry.pushedAt === undefined ? "" : utcDayOf(timestampDate(entry.pushedAt));
              const number = history.hasMore ? "" : `version ${count - index}`;
              const words = historyWordsOf(entry.message);
              return (
                <li key={entry.digest} className="stg:flex stg:items-center stg:gap-3 stg:px-4 stg:py-2.5">
                  <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                    <span className="stg:text-sm stg:font-medium">
                      {words.title}
                      {entry.isCurrent && " "}
                      {entry.isCurrent && (
                        <span className="stg:ml-2 stg:rounded-full stg:border stg:border-border stg:px-1.5 stg:text-xs stg:font-normal stg:text-muted-foreground">
                          current
                        </span>
                      )}
                    </span>
                    <span className="stg:text-xs stg:text-muted-foreground">
                      {[at, words.from, number].filter((part) => part !== "").join(" \u00b7 ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={downloader.isDownloading}
                    onClick={() => void downloader.download({ version: entry.digest }).catch(() => undefined)}
                    className="stg:shrink-0 stg:text-sm stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                  >
                    Download
                  </button>
                </li>
              );
            })}
          </ul>
          {history.hasMore && (
            <div>
              <Button variant="outline" size="xs" disabled={history.isLoadingMore} onClick={history.loadMore}>
                Show earlier versions
              </Button>
            </div>
          )}
          {downloader.error !== null && <ErrorMessage error={downloader.error} />}
        </div>
      )}
    </QualityDialog>
  );
}
