"use client";

/**
 * One uploader for skill packages, drawn the same in its three hosts: the
 * Upload skill page, a skill's own page (Upload a new version) and an
 * agent's Skills (Upload a skill, then added to the agent).
 *
 * Before a file it says what a package holds and its limits. After a file it
 * says what uploading will do before anything is uploaded: a new skill, or a
 * new version numbered as the server will number it, which of the skill's
 * agents get it and which keep the version they're on, and which files
 * change, each openable line by line against the current version. An upload
 * whose files are an earlier version's makes that version current again and
 * adds none (the server's push points back at content it has kept), and one
 * whose files are the current version's has nothing to upload. What changed
 * becomes the version's message on the Versions tab.
 *
 * The package is read on the person's computer; only the current version's
 * changed files are read from the server (`skill.listFiles` and
 * `skill.readFile`, which check the reader may view the skill).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowLeft, Bot, CircleAlert, RotateCw, Upload } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import { useOrganization } from "../organization/useOrganization.js";
import { cardClasses } from "../internal/surface/Card.js";
import { Notice } from "../internal/surface/Notice.js";
import { Button } from "../button/Button.js";
import { HiddenFileInput, TextInput } from "../internal/form/index.js";
import { PackageCompare, byRows, fileCounts, type CompareSummary } from "../internal/package-compare/PackageCompare.js";
import type { CompareSide, PackageCompareFile } from "../internal/package-compare/compare-files.js";
import { getTextRenderMode } from "../run/text-content.js";
import type { VersionEntry } from "../version-history/types.js";
import { skillSlugOf } from "./skill-name.js";
import { packageProblemWords, useSkillUpload, type SkillPackageProblem, type SkillUploadPreview } from "./useSkillUpload.js";
import { usePushSkill } from "./usePushSkill.js";
import { useUploadPlan, type UploadPlan, type UploadUsers } from "./internal/useUploadPlan.js";
import { SKILL_USERS_UNSUPPORTED } from "./SkillAnatomy.js";
import { followedVersion, type SkillUser } from "./skill-users.js";
import { skillVersionName } from "./skill-version-words.js";
import { isScript, MANIFEST, SKILL_FOLDERS } from "./SkillPackageViewer.js";
import { scriptNote, skillRowNote } from "./SkillCompareView.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** What an upload did, said once it is done: "Version 4 of chart-of-accounts is up". */
export interface SkillUploadOutcome {
  /** "Version 4 of chart-of-accounts is up", "chart-of-accounts is up". */
  readonly title: string;
  /** Who gets it and who stays: "The Ledger reviewer gets it at its next message. Variance Reporter stays on Version 3 (tag stable)." */
  readonly detail: string;
}

/** Props for {@link SkillUploader}. */
export interface SkillUploaderProps {
  /** Organization that will own the uploaded skill. */
  readonly org: string;
  /** Optional version tag for the push (e.g. "stable"). */
  readonly tag?: string;
  /**
   * The skill the host is showing, by its name, when the upload is its new
   * version: a package named otherwise is said before it is uploaded.
   */
  readonly forSkill?: string;
  /** The agent the uploaded skill is then added to, by its name: "Upload and add to Ledger reviewer". */
  readonly addTo?: string;
  /** `"card"` (default) draws the uploader as a card; `"plain"` leaves the frame to a dialog. */
  readonly variant?: "card" | "plain";
  /** Called as a file's changes open and close, so a host can widen for them. */
  readonly onComparingChange?: (comparing: boolean) => void;
  /** Called after a successful push with the persisted skill resource and what it did. */
  readonly onComplete?: (skill: Skill, outcome: SkillUploadOutcome) => void;
  /** Called when the user cancels the upload flow. */
  readonly onCancel?: () => void;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * The skill uploader: a package dropped or chosen, what uploading it will
 * do, then the upload.
 *
 * Zero Console dependencies — safe for platform builder embedding.
 * All visual properties flow through `--stgm-*` design tokens.
 *
 * The pushed skill names its organization by id; the console URL carries
 * the slug.
 *
 * @example
 * ```tsx
 * function UploadSkillPage({ onOpen, onBack }: { onOpen: (href: string) => void; onBack: () => void }) {
 *   const slugForOrg = useOrgSlugForId();
 *   return (
 *     <SkillUploader
 *       org="acme"
 *       onComplete={(skill) => onOpen(`/library/skills/${slugForOrg(skill.metadata?.org ?? "")}/${skill.metadata?.slug}`)}
 *       onCancel={onBack}
 *     />
 *   );
 * }
 * ```
 */
export function SkillUploader({
  org,
  tag,
  forSkill,
  addTo,
  variant = "card",
  onComparingChange,
  onComplete,
  onCancel,
  className,
}: SkillUploaderProps) {
  const stigmer = useStigmer();
  const upload = useSkillUpload();
  const { push, isPushing, error: pushError, clearError } = usePushSkill();
  const plan = useUploadPlan(org, upload.preview, upload.artifact);
  const orgName = useOrgDisplayName(org);
  const [chosen, setChosen] = useState("");
  const [message, setMessage] = useState("");
  const [comparing, setComparing] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onComparingChange?.(comparing !== null);
  }, [comparing, onComparingChange]);
  // Gone with a file's changes open (the dialog closed, or the upload done):
  // the host's frame narrows again.
  const comparingChange = useRef(onComparingChange);
  useEffect(() => {
    comparingChange.current = onComparingChange;
  }, [onComparingChange]);
  useEffect(() => () => comparingChange.current?.(false), []);

  const choose = useCallback(
    (file: File) => {
      clearError();
      setMessage("");
      setComparing(null);
      setChosen(file.name);
      void upload.processFile(file);
    },
    [upload, clearError],
  );

  const preview = upload.preview;
  const reader = useZipReader(stigmer, plan, preview);

  // The package read and chosen: what the primary act sends.
  const ready = upload.artifact !== null && preview !== null ? { artifact: upload.artifact, name: preview.name } : null;
  const handlePush = useCallback(
    async ({ artifact, name }: { readonly artifact: Uint8Array; readonly name: string }) => {
      clearError();
      const outcome = outcomeOf(plan, name, tag, addTo);
      try {
        const skill = await push({ org, artifact, tag, ...(plan.kind === "version" && message.trim() !== "" ? { message: message.trim() } : {}) });
        onComplete?.(skill, outcome);
      } catch {
        // The refusal is drawn from usePushSkill's state.
      }
    },
    [clearError, plan, tag, addTo, push, org, message, onComplete],
  );

  const files = preview === null ? [] : [...preview.contents.keys()].sort();
  const bytes = preview === null ? 0 : preview.totalSize;

  let body: ReactNode;
  let primary: { readonly label: string; readonly enabled: boolean } | null = { label: "Upload", enabled: false };
  let chooseAgain = true;

  if (upload.isProcessing) {
    body = <Reading fileName={chosen} orgName={orgName} />;
  } else if (upload.problem !== null) {
    body = (
      <>
        <ProblemNotice problem={upload.problem} />
        <DropZone onFile={choose} />
      </>
    );
    primary = null;
  } else if (preview === null) {
    body = (
      <>
        <DropZone onFile={choose} />
        <div className="stg:flex stg:flex-col stg:gap-2">
          <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">What the .zip holds</p>
          <PackageShape />
        </div>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          From a repository: <code className="stg:font-mono stg:text-foreground">stigmer push skill ./{forSkill ?? "my-skill"}</code>
        </p>
      </>
    );
    chooseAgain = false;
  } else if (isPushing) {
    const version = plan.kind === "version" && plan.number !== undefined ? `Version ${plan.number} of ` : "";
    body = (
      <Progress
        title={`Uploading ${version}${preview.name}…`}
        detail={`${plural(files.length, "file", "files")}, ${kilobytes(bytes)}.${plan.kind === "new" ? "" : " Agents keep the version they\u2019re on until it\u2019s done."}`}
      />
    );
    primary = { label: "Uploading…", enabled: false };
    chooseAgain = false;
  } else if (pushError !== null) {
    body = (
      <Notice tone="failed" role="alert" icon={<CircleAlert className="stg:size-4" aria-hidden="true" />} headline={`Couldn\u2019t upload ${preview.name}`}>
        <p className="stg:m-0">The server said: {refusalWords(pushError)}. Nothing was saved.</p>
      </Notice>
    );
    primary = { label: primaryLabel(plan, preview.name, addTo, forSkill, tag), enabled: false };
  } else if (plan.kind === "check-failed") {
    body = (
      <Notice tone="failed" role="alert" icon={<CircleAlert className="stg:size-4" aria-hidden="true" />} headline={`Couldn\u2019t check whether ${preview.name} exists`}>
        <p className="stg:m-0">
          The server didn&rsquo;t answer, so this can&rsquo;t say yet whether the upload makes a new skill or a new version, or who gets it.
        </p>
        <Button variant="outline" size="xs" icon={<RotateCw className="stg:size-3.5" aria-hidden="true" />} onClick={plan.retry} className="stg:mt-2">
          Try again
        </Button>
      </Notice>
    );
  } else if (comparing !== null && plan.kind === "version" && Array.isArray(plan.files)) {
    const from = plan.current !== undefined ? skillVersionName(plan.current) : "the current version";
    body = (
      <div className="stg:flex stg:flex-col stg:gap-2">
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
          <Button variant="outline" size="xs" icon={<ArrowLeft className="stg:size-3.5" aria-hidden="true" />} onClick={() => setComparing(null)}>
            Back to the upload
          </Button>
          <span className="stg:text-xs stg:text-muted-foreground">What your .zip changes, before anything is uploaded</span>
        </div>
        <PackageCompare
          label={`${preview.name}: ${from} and your .zip compared`}
          bar={(summary) => <UploadBar from={from} summary={summary} />}
          files={plan.files}
          isLoading={false}
          error={null}
          failedTitle={`Couldn\u2019t compare ${preview.name} with your .zip`}
          read={reader}
          fromLabel={from}
          folders={SKILL_FOLDERS}
          first={MANIFEST}
          rowNote={skillRowNote}
          fileNote={scriptNote(Array.isArray(plan.users) ? plan.users : null)}
          open={comparing}
          onOpenChange={setComparing}
        />
      </div>
    );
    primary = { label: primaryLabel(plan, preview.name, addTo, forSkill, tag), enabled: true };
  } else if (plan.kind === "checking") {
    body = <Reading fileName={chosen} orgName={orgName} />;
  } else {
    body = (
      <Plan
        plan={plan}
        preview={preview}
        orgName={orgName}
        forSkill={forSkill}
        addTo={addTo}
        tag={tag}
        message={message}
        onMessage={setMessage}
        onOpen={setComparing}
        read={reader}
      />
    );
    // The current version's own files upload nothing, unless the push still
    // does something here: it adds the skill to an agent, or moves a tag.
    primary = plan.kind === "same" && addTo === undefined && tag === undefined ? null : { label: primaryLabel(plan, preview.name, addTo, forSkill, tag), enabled: true };
  }

  return (
    <div className={cn(variant === "card" && cardClasses({ flush: true }), "stg:flex stg:flex-col", className)}>
      <div className={cn("stg:flex stg:flex-col stg:gap-4", variant === "card" ? "stg:p-4" : "stg:pb-4")}>{body}</div>
      <div className={cn("stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-t stg:border-border", variant === "card" ? "stg:px-4 stg:py-3" : "stg:pt-3")}>
        {chooseAgain && (
          <Button variant="ghost" onClick={() => picker.current?.click()}>
            Choose another file
          </Button>
        )}
        <HiddenFileInput
          ref={picker}
          accept=".zip"
          aria-label="Choose another skill package"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) choose(file);
            event.target.value = "";
          }}
        />
        <span className="stg:flex-1" />
        {onCancel !== undefined && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {primary !== null && (
          <Button onClick={() => ready !== null && void handlePush(ready)} disabled={!primary.enabled || ready === null}>
            {primary.label}
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Before a file
// ---------------------------------------------------------------------------

/** The zone a package is dropped on or chosen from. */
function DropZone({ onFile }: { readonly onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file !== undefined) onFile(file);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload skill package"
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      onClick={() => input.current?.click()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          input.current?.click();
        }
      }}
      className={cn(
        "stg:flex stg:cursor-pointer stg:flex-col stg:items-center stg:gap-1 stg:rounded-xl stg:border stg:border-dashed stg:px-6 stg:py-8 stg:text-center stg:transition-colors",
        "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
        over ? "stg:border-foreground stg:bg-accent" : "stg:border-border-strong stg:bg-faint stg:hover:border-muted-foreground",
      )}
    >
      <Upload className="stg:mb-1 stg:size-5 stg:text-foreground" aria-hidden="true" />
      <span className="stg:text-sm stg:font-medium stg:text-foreground">{over ? "Drop to read it" : "Drop a skill package here"}</span>
      <span className="stg:text-xs stg:text-muted-foreground">or choose a .zip from your computer</span>
      <HiddenFileInput
        ref={input}
        accept=".zip"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) onFile(file);
          event.target.value = "";
        }}
      />
    </div>
  );
}

/**
 * What a skill package holds, and its limits: the folder, SKILL.md and the
 * folders it may keep, then the server's limits (`docs/skills.mdx`, "Size
 * limits") and its name rule.
 */
export function PackageShape({ className }: { readonly className?: string }) {
  const rows: readonly (readonly [string, ReactNode, boolean])[] = [
    ["my-skill/", "the folder; zip what is inside it", true],
    [
      MANIFEST,
      <>
        <span className="stg:font-medium stg:text-foreground">Required.</span> Starts with a header holding its <code className="stg:font-mono">name</code> and{" "}
        <code className="stg:font-mono">description</code>, then what it teaches
      </>,
      false,
    ],
    ["references/", "Optional. Documents it reads when SKILL.md points to them", false],
    ["scripts/", "Optional. Code it runs, only for an agent with a computer", false],
    ["assets/", "Optional. Templates and files it hands back", false],
  ];
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1.5 stg:rounded-lg stg:border stg:border-border stg:px-3 stg:py-2", className)}>
      {rows.map(([path, note, folder]) => (
        <div key={path} className="stg:grid stg:grid-cols-[7rem_minmax(0,1fr)] stg:gap-3 stg:text-xs">
          <code className={cn("stg:font-mono stg:text-foreground", folder && "stg:font-medium")}>{path}</code>
          <span className={folder || path !== MANIFEST ? "stg:text-muted-foreground" : "stg:text-foreground"}>{note}</span>
        </div>
      ))}
      <p className="stg:m-0 stg:mt-1 stg:text-xs stg:text-muted-foreground">
        Up to 100 MB zipped and 500 MB unzipped, 10,000 files; SKILL.md up to 1 MB. A name of 2 to 63 characters: lowercase letters, digits, hyphens and dots, starting with
        a letter and ending with a letter or digit.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

function Reading({ fileName, orgName }: { readonly fileName: string; readonly orgName: string }) {
  return (
    <Progress
      title={`Reading ${fileName !== "" ? fileName : "the .zip"}…`}
      detail={`Checking what\u2019s inside, then whether ${orgName} already has a skill by its name.`}
    />
  );
}

/** Work in flight: what, a bar that runs while it does, and what it means meanwhile. */
function Progress({ title, detail }: { readonly title: string; readonly detail: string }) {
  return (
    <div role="status" className="stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:border-border stg:p-4">
      <span className="stg:text-sm stg:font-medium stg:text-foreground">{title}</span>
      <span className="stg:relative stg:h-1 stg:overflow-hidden stg:rounded-full stg:bg-muted" aria-hidden="true">
        <span className="stg:absolute stg:inset-y-0 stg:left-0 stg:w-1/3 stg:animate-pulse stg:rounded-full stg:bg-foreground" />
      </span>
      <span className="stg:text-xs stg:text-muted-foreground">{detail}</span>
    </div>
  );
}

function ProblemNotice({ problem }: { readonly problem: SkillPackageProblem }) {
  const { title, fix } = packageProblemWords(problem);
  return (
    <Notice tone="failed" role="alert" icon={<CircleAlert className="stg:size-4" aria-hidden="true" />} headline={title}>
      <p className="stg:m-0">{problem.kind === "no-header" ? <HeaderFix /> : problem.kind === "no-name" ? <NameFix /> : fix}</p>
    </Notice>
  );
}

function HeaderFix() {
  return (
    <>
      Put the name and description between two lines of three dashes at the very top: <code className="stg:font-mono">---</code>{" "}
      <code className="stg:font-mono">name: chart-of-accounts</code> <code className="stg:font-mono">description: …</code> <code className="stg:font-mono">---</code>
    </>
  );
}

function NameFix() {
  return (
    <>
      Add a line such as <code className="stg:font-mono">name: chart-of-accounts</code>: it becomes the skill&rsquo;s name and its address.
    </>
  );
}

interface PlanProps {
  readonly plan: Exclude<UploadPlan, { readonly kind: "checking" } | { readonly kind: "check-failed" }>;
  readonly preview: SkillUploadPreview;
  readonly orgName: string;
  readonly forSkill?: string;
  readonly addTo?: string;
  readonly tag?: string;
  readonly message: string;
  readonly onMessage: (message: string) => void;
  readonly onOpen: (path: string) => void;
  readonly read: (side: CompareSide, path: string) => Promise<string>;
}

/** What uploading the package will do. */
function Plan({ plan, preview, orgName, forSkill, addTo, tag, message, onMessage, onOpen, read }: PlanProps) {
  const baseId = useId();
  const name = preview.name;
  const otherName =
    namedOtherwise(forSkill, name) ? (
      <Notice tone="paused" icon={<CircleAlert className="stg:size-4" aria-hidden="true" />} headline={`This package is named ${name}, not ${forSkill}`}>
        <p className="stg:m-0">
          Uploading it {plan.kind === "new" ? "makes" : "updates"} {name}, and {forSkill} stays as it is.
        </p>
      </Notice>
    ) : null;

  if (plan.kind === "new") {
    return (
      <>
        {otherName}
        <Section
          title={`A new skill, ${name}`}
          line={`No skill in ${orgName} is named ${name}. It reaches no agent until an agent names it${addTo !== undefined ? `; uploading here adds it to ${addTo}` : ""}.`}
        >
          <dl className="stg:m-0 stg:grid stg:grid-cols-[9rem_minmax(0,1fr)] stg:gap-x-4 stg:gap-y-1.5 stg:text-sm">
            <dt className="stg:text-muted-foreground">Name</dt>
            <dd className="stg:m-0 stg:font-mono stg:text-foreground">{name}</dd>
            <dt className="stg:text-muted-foreground">The line agents see</dt>
            <dd className="stg:m-0 stg:text-foreground">{preview.description !== "" ? preview.description : <span className="stg:text-muted-foreground">None</span>}</dd>
          </dl>
          {preview.description === "" && (
            <Notice tone="paused" icon={<CircleAlert className="stg:size-4" aria-hidden="true" />} headline="No description">
              <p className="stg:m-0">
                Agents will see only &ldquo;Skill: {name}&rdquo; and may never reach for it. Add a{" "}
                <code className="stg:font-mono">description</code> to SKILL.md&rsquo;s header.
              </p>
            </Notice>
          )}
          <FileList caption={plural(preview.contents.size, "file", "files")} preview={preview} />
        </Section>
      </>
    );
  }

  if (plan.kind === "same") {
    const current = plan.current !== undefined ? skillVersionName(plan.current) : "the current version";
    return (
      <>
        {otherName}
        <Section
          title={addTo !== undefined || tag !== undefined ? `These are ${current}\u2019s files` : `Nothing to upload: these are ${current}\u2019s files`}
          line={
            addTo !== undefined
              ? `This package is ${name}\u2019s current version, file for file, so no version is added; ${addTo} gets ${current}.`
              : tag !== undefined
                ? `This package is ${name}\u2019s current version, file for file, so no version is added; uploading it tags ${current} ${tag}.`
                : `This package is ${name}\u2019s current version, file for file, so uploading it would change nothing.`
          }
        >
          <FileList caption={plural(preview.contents.size, "file", "files")} preview={preview} />
        </Section>
      </>
    );
  }

  if (plan.kind === "earlier") {
    const version = skillVersionName(plan.version);
    return (
      <>
        {otherName}
        <Section title={`The same files as ${version}`} line={`Uploading makes ${version} current again and adds no version.`} currentLine={currentWords(plan.current)}>
          <WhoGets users={plan.users} versions={plan.versions} skillName={name} getting={version} gettingEntry={plan.version} tag={tag} />
          <FileList caption={plural(preview.contents.size, "file", "files")} preview={preview} />
        </Section>
      </>
    );
  }

  const getting = plan.number !== undefined ? `Version ${plan.number}` : "the new version";
  const from = plan.current !== undefined ? skillVersionName(plan.current) : "the current version";
  const files = Array.isArray(plan.files) ? plan.files : null;
  const changed = files === null ? null : files.filter((file) => file.change !== "unchanged").length;
  const messageId = `${baseId}-message`;
  return (
    <>
      {otherName}
      <Section title={`A new version of ${name}`} currentLine={currentWords(plan.current)}>
        <WhoGets users={plan.users} versions={plan.versions} skillName={name} getting={getting} tag={tag} />
        <div className="stg:flex stg:flex-col stg:gap-1">
          <label htmlFor={messageId} className="stg:text-sm stg:font-medium stg:text-foreground">
            What changed <span className="stg:font-normal stg:text-muted-foreground">(optional, one line)</span>
          </label>
          <TextInput
            id={messageId}
            value={message}
            maxLength={200}
            placeholder="Say what this version adds or fixes, for the Versions tab"
            onChange={(event) => onMessage(event.target.value)}
          />
        </div>
        {files === null ? (
          plan.files === "failed" ? (
            <FileList caption={plural(preview.contents.size, "file", "files")} preview={preview} />
          ) : (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground" role="status">
              Checking which files changed from {from}…
            </p>
          )
        ) : (
          <ChangedFiles
            caption={`${plural(preview.contents.size, "file", "files")} · ${changed} changed from ${from}`}
            files={files}
            onOpen={onOpen}
            read={read}
          />
        )}
      </Section>
    </>
  );
}

function Section({ title, line, currentLine, children }: { readonly title: string; readonly line?: string; readonly currentLine?: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="stg:flex stg:flex-col stg:gap-4 stg:rounded-lg stg:border stg:border-border stg:p-4">
      <div className="stg:flex stg:flex-col stg:gap-0.5">
        <h3 className="stg:m-0 stg:text-lg stg:font-semibold stg:text-foreground">{title}</h3>
        {line !== undefined && <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{line}</p>}
        {currentLine !== undefined && currentLine !== "" && <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{currentLine}</p>}
      </div>
      {children}
    </section>
  );
}

/** "Its current version: Version 3, uploaded 28 Dec by Grace Hopper, tag stable". */
function currentWords(current: VersionEntry | undefined): string {
  if (current === undefined) return "";
  const by = current.actor?.displayName ?? current.actor?.email;
  const day = current.timestamp.getTime() > 0 ? current.timestamp.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
  const uploaded = day !== "" ? `, uploaded ${day}${by !== undefined ? ` by ${by}` : ""}` : "";
  return `Its current version: ${skillVersionName(current)}${uploaded}${current.tag !== undefined ? `, tag ${current.tag}` : ""}`;
}

interface WhoGetsProps {
  readonly users: UploadUsers;
  readonly versions: readonly VersionEntry[];
  readonly skillName: string;
  /** What the newest-followers get: "Version 4", or an earlier version's name. */
  readonly getting: string;
  /** The earlier version the upload makes current, when it does. */
  readonly gettingEntry?: VersionEntry;
  readonly tag?: string;
}

/** Each of the skill's agents, and whether it gets the upload or keeps its version. */
function WhoGets({ users, versions, skillName, getting, gettingEntry, tag }: WhoGetsProps) {
  if (users === null) {
    return (
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground" role="status">
        Reading which agents use {skillName}…
      </p>
    );
  }
  if (users === "unsupported" || users instanceof Error) {
    return (
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">Who gets {getting}</span>
        <span className="stg:text-sm stg:text-muted-foreground">
          {users === "unsupported" ? SKILL_USERS_UNSUPPORTED : `Couldn\u2019t read which agents use ${skillName}; agents that follow the newest get ${getting} at their next message.`}
        </span>
      </div>
    );
  }
  if (users.length === 0) {
    return (
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">Who gets {getting}</span>
        <span className="stg:text-sm stg:text-muted-foreground">No agent uses {skillName} yet: an agent gets it once the agent names it.</span>
      </div>
    );
  }
  const rows = users.map((user) => ({ user, ...fate(user, versions, getting, gettingEntry, tag) }));
  const gets = rows.filter((row) => row.gets).length;
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <span className="stg:text-sm stg:font-medium stg:text-foreground">Who gets {getting}</span>
      <ul aria-label={`Who gets ${getting}`} className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:rounded-lg stg:border stg:border-border stg:p-0">
        {rows.map(({ user, words, gets: getsIt }) => (
          <li key={user.id} className="stg:flex stg:items-center stg:gap-3 stg:border-t stg:border-border stg:px-3 stg:py-2 stg:first:border-t-0">
            <Bot className="stg:size-4 stg:shrink-0 stg:text-muted-foreground" aria-hidden="true" />
            <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
              <span className="stg:text-sm stg:font-medium stg:text-foreground">{user.name}</span>
              <span className="stg:text-xs stg:text-muted-foreground">{words}</span>
            </span>
            <span className="stg:shrink-0 stg:whitespace-nowrap stg:rounded stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-xs stg:text-foreground">
              {getsIt ? "gets it" : "keeps its version"}
            </span>
          </li>
        ))}
      </ul>
      <span className="stg:text-xs stg:text-muted-foreground">{getsSummary(rows.length, gets, skillName)}</span>
    </div>
  );
}

/** Whether an agent gets the upload, and why, in words. */
function fate(
  user: SkillUser,
  versions: readonly VersionEntry[],
  getting: string,
  gettingEntry: VersionEntry | undefined,
  tag: string | undefined,
): { readonly gets: boolean; readonly words: string } {
  const on = followedVersion(user.follow, versions);
  const onName = on !== undefined ? skillVersionName(on) : "the version it\u2019s on";
  switch (user.follow.kind) {
    case "newest":
      return { gets: true, words: `follows the newest: gets ${getting} at its next message` };
    case "tag":
      if (tag !== undefined && tag === user.follow.tag) {
        return { gets: true, words: `follows the tag ${user.follow.tag}: gets ${getting}, since this upload carries it` };
      }
      return {
        gets: false,
        words: `follows the tag ${user.follow.tag}: keeps ${onName}, since this upload carries ${tag !== undefined && tag !== "" ? `the tag ${tag}` : "no tag"}`,
      };
    case "held":
      if (gettingEntry !== undefined && gettingEntry.id === user.follow.hash) return { gets: false, words: `held at ${getting}: keeps it` };
      return { gets: false, words: `held at ${onName}: keeps it` };
  }
}

/** "3 agents use chart-of-accounts: 1 gets this at its next message, 2 keep the version they're on." */
function getsSummary(total: number, gets: number, skillName: string): string {
  const keep = total - gets;
  const uses = `${total === 1 ? "1 agent uses" : `${total} agents use`} ${skillName}`;
  if (keep === 0) return total === 1 ? `${uses}, and it gets this at its next message.` : `${uses}, and all of them get this at their next message.`;
  if (gets === 0) return total === 1 ? `${uses}, and it keeps the version it\u2019s on.` : `${uses}, and all of them keep the version they\u2019re on.`;
  return `${uses}: ${gets} ${gets === 1 ? "gets" : "get"} this at ${gets === 1 ? "its" : "their"} next message, ${keep} ${keep === 1 ? "keeps the version it\u2019s" : "keep the version they\u2019re"} on.`;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const DECODER = new TextDecoder();

/** A package's files with what each is: lines, rows, a script's mark, a size. */
function FileList({ caption, preview }: { readonly caption: string; readonly preview: SkillUploadPreview }) {
  const paths = [...preview.contents.keys()].sort(byManifestFirst);
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">{caption}</p>
      <ul aria-label="Files" className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:rounded-lg stg:border stg:border-border stg:p-0">
        {paths.map((path) => (
          <li key={path} className="stg:flex stg:items-center stg:justify-between stg:gap-3 stg:border-t stg:border-border stg:px-3 stg:py-2 stg:first:border-t-0">
            <code className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs stg:text-foreground">{path}</code>
            <span className="stg:shrink-0 stg:text-xs stg:text-muted-foreground">{fileWords(path, preview.contents.get(path)!)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "31 lines", "8 rows", "runs only with a computer", "12 KB". */
function fileWords(path: string, bytes: Uint8Array): string {
  if (isScript(path)) return "runs only with a computer";
  if (bytes.includes(0)) return kilobytes(bytes.length);
  const text = DECODER.decode(bytes);
  const lines = text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
  if (getTextRenderMode(path, null) === "csv") return plural(Math.max(lines - 1, 0), "row", "rows");
  return plural(lines, "line", "lines");
}

interface ChangedFilesProps {
  readonly caption: string;
  readonly files: readonly PackageCompareFile[];
  readonly onOpen: (path: string) => void;
  readonly read: (side: CompareSide, path: string) => Promise<string>;
}

/** The package's files marked against the current version, each opening its changes. */
function ChangedFiles({ caption, files, onOpen, read }: ChangedFilesProps) {
  const counts = useChangeCounts(files, read);
  const shown = [...files].sort((a, b) => byManifestFirst(a.path, b.path));
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">{caption}</p>
      <ul aria-label="Files" className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:rounded-lg stg:border stg:border-border stg:p-0">
        {shown.map((file) => (
          <li key={file.path} className="stg:border-t stg:border-border stg:first:border-t-0">
            <button
              type="button"
              onClick={() => onOpen(file.path)}
              className="stg:flex stg:w-full stg:cursor-pointer stg:items-center stg:justify-between stg:gap-3 stg:px-3 stg:py-2 stg:text-left stg:hover:bg-muted-subtle stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
            >
              <code className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs stg:text-foreground stg:underline stg:decoration-border stg:underline-offset-2">{file.path}</code>
              <ChangeNote file={file} counts={counts.get(file.path)} />
            </button>
          </li>
        ))}
      </ul>
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
        Open a file to see what changes, line by line, before you upload. Read on your computer; nothing is uploaded yet.
      </p>
    </div>
  );
}

const MARK: Record<Exclude<PackageCompareFile["change"], "unchanged">, { readonly letter: string; readonly word: string }> = {
  modified: { letter: "M", word: "changed" },
  added: { letter: "A", word: "added" },
  removed: { letter: "D", word: "removed" },
};

function ChangeNote({ file, counts }: { readonly file: PackageCompareFile; readonly counts: { readonly added: number; readonly removed: number; readonly rows: boolean } | undefined }) {
  if (file.change === "unchanged") return <span className="stg:shrink-0 stg:text-xs stg:text-muted-foreground">same</span>;
  const mark = MARK[file.change];
  return (
    <span className="stg:inline-flex stg:shrink-0 stg:items-center stg:gap-1.5 stg:text-xs stg:text-muted-foreground">
      <span className="stg:sr-only">{mark.word}</span>
      <span aria-hidden="true" className="stg:font-mono stg:font-medium stg:text-foreground">
        {mark.letter}
      </span>
      {counts !== undefined && (
        <>
          {counts.added > 0 && <span className="stg:text-diff-added-fg">+{counts.added}</span>}
          {counts.removed > 0 && <span className="stg:text-diff-removed-fg">−{counts.removed}</span>}
          <span>{counts.rows ? "rows" : "lines"}</span>
        </>
      )}
    </span>
  );
}

const COUNT_LIMIT_BYTES = 10 * 1024 * 1024;

/** Each changed file's lines (or a CSV's rows) added and removed, read once; nothing past 10 MB together. */
function useChangeCounts(files: readonly PackageCompareFile[], read: (side: CompareSide, path: string) => Promise<string>) {
  const [counts, setCounts] = useState<ReadonlyMap<string, { readonly added: number; readonly removed: number; readonly rows: boolean }>>(new Map());
  useEffect(() => {
    const changed = files.filter((file) => file.change !== "unchanged");
    if (changed.reduce((sum, file) => sum + file.bytesBoth, 0) > COUNT_LIMIT_BYTES) return;
    let live = true;
    for (const file of changed) {
      const side = (which: CompareSide) =>
        (which === "before" && file.change === "added") || (which === "after" && file.change === "removed") ? Promise.resolve("") : read(which, file.path);
      void Promise.all([side("before"), side("after")]).then(
        ([before, after]) => {
          // A count for files since replaced is dropped.
          if (live) setCounts((was) => new Map(was).set(file.path, countOf(file.path, { before, after })));
        },
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [files, read]);
  return counts;
}

/** A changed file's lines (or a CSV's rows) added and removed. */
function countOf(path: string, texts: { readonly before: string; readonly after: string }) {
  return { ...fileCounts(path, texts), rows: byRows(path, texts) };
}

/**
 * Reads a file of the comparison: the current version's from the server,
 * the upload's from the .zip on the person's computer; each read once.
 */
function useZipReader(
  stigmer: ReturnType<typeof useStigmer>,
  plan: UploadPlan,
  preview: SkillUploadPreview | null,
): (side: CompareSide, path: string) => Promise<string> {
  const skillId = plan.kind === "version" ? (plan.skill.metadata?.id ?? "") : "";
  const versionHash = plan.kind === "version" ? (plan.skill.status?.versionHash ?? "") : "";
  return useMemo(() => {
    const cache = new Map<string, Promise<string>>();
    return (side: CompareSide, path: string) => {
      const key = `${side}\n${path}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const text =
        side === "after"
          ? Promise.resolve(DECODER.decode(preview?.contents.get(path) ?? new Uint8Array()))
          : stigmer.skill.readFile({ skillId, versionHash, path }).then((answer) => DECODER.decode(answer.content));
      cache.set(key, text);
      text.catch(() => cache.delete(key));
      return text;
    };
  }, [stigmer, skillId, versionHash, preview]);
}

/** The comparison's bar for an upload: "Version 3 → your .zip · 2 of 4 files changed · +4 −1 · read on your computer; nothing is uploaded yet". */
function UploadBar({ from, summary }: { readonly from: string; readonly summary: CompareSummary }) {
  return (
    <>
      <span className="stg:text-sm stg:font-medium stg:text-foreground">{from}</span>
      <span className="stg:text-muted-foreground" aria-hidden="true">
        →
      </span>
      <span className="stg:text-sm stg:font-medium stg:text-foreground">your .zip</span>
      <span className="stg:text-xs stg:text-muted-foreground">
        {summary.changed} of {summary.total} {summary.total === 1 ? "file" : "files"} changed
        {summary.counts !== null && (
          <>
            {" · "}
            <span className="stg:text-diff-added-fg">+{summary.counts.added}</span> <span className="stg:text-diff-removed-fg">−{summary.counts.removed}</span>
          </>
        )}
        {" · read on your computer; nothing is uploaded yet"}
      </span>
    </>
  );
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

function primaryLabel(plan: UploadPlan, name: string, addTo: string | undefined, forSkill: string | undefined, tag: string | undefined): string {
  if (plan.kind === "earlier") return `Make ${skillVersionName(plan.version)} current`;
  if (addTo !== undefined) return plan.kind === "same" ? `Add to ${addTo}` : `Upload and add to ${addTo}`;
  if (plan.kind === "same") return `Tag ${plan.current !== undefined ? skillVersionName(plan.current) : "it"} ${tag ?? ""}`.trimEnd();
  // A package named otherwise, on another skill's page: the button says where it goes.
  if (namedOtherwise(forSkill, name)) return `Upload to ${name}`;
  return plan.kind === "version" && plan.number !== undefined ? `Upload Version ${plan.number}` : `Upload ${name}`;
}

/** Whether a package names another skill than the host's: the server finds a skill by its slug, so names giving one slug are one skill. */
function namedOtherwise(forSkill: string | undefined, name: string): boolean {
  return forSkill !== undefined && skillSlugOf(forSkill) !== skillSlugOf(name);
}

/** What the upload did, for the host to say once it is done. */
function outcomeOf(plan: UploadPlan, name: string, tag: string | undefined, addTo: string | undefined): SkillUploadOutcome {
  if (plan.kind === "same") {
    const current = plan.current !== undefined ? skillVersionName(plan.current) : "Its current version";
    return addTo !== undefined
      ? { title: `${name} is added to ${addTo}`, detail: `${addTo} gets ${current} at its next message.` }
      : { title: `${current} of ${name} is tagged ${tag ?? ""}`.trimEnd(), detail: "No version was added." };
  }
  if (plan.kind === "version" || plan.kind === "earlier") {
    const getting = plan.kind === "earlier" ? skillVersionName(plan.version) : plan.number !== undefined ? `Version ${plan.number}` : "The new version";
    const title = plan.kind === "earlier" ? `${getting} of ${name} is current again` : `${getting} of ${name} is up`;
    const users = Array.isArray(plan.users) ? plan.users : [];
    const gettingEntry = plan.kind === "earlier" ? plan.version : undefined;
    const gets = users.filter((user) => fate(user, plan.versions, getting, gettingEntry, tag).gets);
    const keeps = users.filter((user) => !gets.includes(user));
    const sentences: string[] = [];
    if (gets.length > 0) sentences.push(`${listWords(gets.map((user) => user.name))} ${gets.length === 1 ? "gets" : "get"} it at ${gets.length === 1 ? "its" : "their"} next message.`);
    if (keeps.length > 0) {
      sentences.push(
        `${keeps
          .map((user) => {
            const on = followedVersion(user.follow, plan.versions);
            const onName = on !== undefined ? skillVersionName(on) : "its version";
            return `${user.name} stays on ${onName}${user.follow.kind === "tag" ? ` (tag ${user.follow.tag})` : ""}`;
          })
          .join("; ")}.`,
      );
    }
    return { title, detail: sentences.join(" ") };
  }
  return { title: `${name} is up`, detail: "It reaches an agent once the agent names it." };
}

function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The server's refusal in its own words, without the transport's prefix. */
function refusalWords(error: Error): string {
  return error.message.replace(/^\[[a-z_]+\]\s*/i, "").replace(/\.$/, "");
}

function useOrgDisplayName(org: string): string {
  const { organization } = useOrganization(org !== "" ? org : null);
  const name = organization?.metadata?.name ?? "";
  return name !== "" ? name : "your organization";
}

function byManifestFirst(a: string, b: string): number {
  if (a === MANIFEST) return -1;
  if (b === MANIFEST) return 1;
  return a.localeCompare(b);
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

function kilobytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return megabytes(bytes);
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
