"use client";

/**
 * Manage sources: the catalogues the Marketplace reads, in a dialog opened
 * from the sources row. The built-in listed as such (it is code in every
 * Stigmer client and cannot be removed), the sources this browser
 * remembers with Remove, the ones it cannot read with Forget, and, behind
 * a disclosure, the form that adds one. The form is the user's own
 * catalogue (a repository he or his company publishes with a marketplace
 * file); it is never a way to browse a vendor, which is why it sits behind
 * "Add your own catalogue" rather than open on the page, and why nothing
 * here names one. The CLI's `marketplace list`, `add` and `remove` have
 * their twins here; the page itself stays about plugins.
 *
 * Each row also says what its catalogue came to: how many plugins it
 * offers and how many it lists that this console cannot install, with the
 * reader's own sentences behind a disclosure (`marketplace show`'s words).
 * That fact lives here and not under the grid because nobody browsing a
 * storefront can act on a vendor's marketplace file; the person who can,
 * or who wonders where a plugin went, opens this dialog.
 *
 * A repository can carry several plugin lists that offer different plugins
 * (one written for Cursor, one for Claude Code). The form then asks which to
 * read, each with how many plugins it offers, and remembers the answer; a
 * source added before it asked says on its row what it is not showing.
 *
 * A form dialog: no light dismiss on the backdrop, so a stray click never
 * discards a half-typed repository.
 */

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { MarketplaceFileSummary } from "@stigmer/plugin-package";
import {
  GITHUB_SOURCE_SHAPE,
  MARKETPLACE_DIALECT_NAMES,
  describeGitHubSource,
  describeMarketplaceFile,
  marketplaceFileOffer,
} from "@stigmer/plugin-package/client";

import { Button } from "../button/Button.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { UNSTYLED_FIELDSET, UNSTYLED_LIST } from "../internal/element-resets.js";
import { SourceMark } from "./SourceMark.js";
import type { SourceRead } from "./catalog-store.js";
import type { KnownMarketplace, MarketplaceSource } from "./sources/types.js";
import type { AddSourceOutcome, UnreadableMarketplace } from "./useMarketplaces.js";
import { Field, FieldError, Radio, TextInput } from "../internal/form/index.js";

/** Props for {@link ManageSourcesDialog}. */
export interface ManageSourcesDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The catalogue reads, so each row can say what its source came to; a source without a read shows its identity alone. */
  readonly reads?: readonly SourceRead[];
  readonly marketplaces: readonly KnownMarketplace[];
  readonly unreadable: readonly UnreadableMarketplace[];
  readonly isBuiltIn: (name: string) => boolean;
  readonly add: (sourceText: string, name?: string, file?: string) => Promise<AddSourceOutcome>;
  readonly remove: (name: string) => string | null;
}

const NO_READS: readonly SourceRead[] = [];

export function ManageSourcesDialog({ open, onClose, reads = NO_READS, marketplaces, unreadable, isBuiltIn, add, remove }: ManageSourcesDialogProps) {
  const titleId = useId();
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      width="lg"
      className="stg:max-h-[85vh] stg:bg-card stg:text-foreground"
      aria-labelledby={titleId}
    >
      {open && (
        <div className="stg:flex stg:max-h-[85vh] stg:flex-col stg:overflow-y-auto">
          <DialogHeader
            id={titleId}
            title="Sources"
            // Its one act is Close, at its foot.
            hideClose
            description="What the Marketplace shows comes from Stigmer's catalogue, published with each release, and from any catalogue you add. Added sources are remembered in this browser, as the CLI remembers its own."
            onClose={onClose}
          />
          <DialogBody>
          <SourceList reads={reads} marketplaces={marketplaces} unreadable={unreadable} isBuiltIn={isBuiltIn} remove={remove} />
          <details aria-label="Add your own catalogue" className="stg:rounded-md stg:border stg:border-border stg:p-3">
            <summary className="stg:cursor-pointer stg:text-sm stg:font-medium stg:text-foreground">Add your own catalogue</summary>
            <p className="stg:mt-1 stg:mb-3 stg:text-xs stg:text-muted-foreground">
              A repository you or your company publish with a marketplace file, read from GitHub.
            </p>
            <AddSourceForm add={add} />
          </details>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </div>
      )}
    </DialogShell>
  );
}

function SourceList({
  reads,
  marketplaces,
  unreadable,
  isBuiltIn,
  remove,
}: {
  readonly reads: readonly SourceRead[];
  readonly marketplaces: readonly KnownMarketplace[];
  readonly unreadable: readonly UnreadableMarketplace[];
  readonly isBuiltIn: (name: string) => boolean;
  readonly remove: (name: string) => string | null;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <ul className={cn(UNSTYLED_LIST, "stg:divide-y stg:divide-border stg:rounded-md stg:border stg:border-border")} aria-label="Known sources">
        {marketplaces.map((marketplace) => (
          <li key={marketplace.name} className="stg:flex stg:flex-col stg:gap-2 stg:px-3 stg:py-2">
            <div className="stg:flex stg:items-center stg:justify-between stg:gap-4">
              <div className="stg:flex stg:min-w-0 stg:items-center stg:gap-3">
                <SourceMark source={marketplace.source} size="md" />
                <div className="stg:min-w-0">
                  <p className="stg:text-sm stg:text-foreground">{marketplace.name}</p>
                  <p className="stg:font-mono stg:text-xs stg:text-muted-foreground">
                    {describeSource(marketplace.source)}
                    {isBuiltIn(marketplace.name) && marketplace.source.type !== "official" ? " (built in)" : ""}
                  </p>
                </div>
              </div>
              {!isBuiltIn(marketplace.name) && (
                <Button variant="ghost" size="sm" onClick={() => setRefusal(remove(marketplace.name))} aria-label={`Remove source ${marketplace.name}`}>
                  Remove
                </Button>
              )}
            </div>
            <SourceOutcome read={reads.find((candidate) => candidate.marketplace.name === marketplace.name)} />
          </li>
        ))}
        {unreadable.map((entry) => (
          <li key={entry.name} className="stg:flex stg:items-center stg:justify-between stg:gap-4 stg:px-3 stg:py-2" role="alert">
            <div className="stg:min-w-0">
              <p className="stg:text-sm stg:text-foreground">{entry.name}</p>
              <p className="stg:text-xs stg:text-destructive">cannot be read: {entry.reason}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setRefusal(remove(entry.name))} aria-label={`Forget source ${entry.name}`}>
              Forget
            </Button>
          </li>
        ))}
      </ul>
      {refusal && (
        <FieldError>
          {refusal}
        </FieldError>
      )}
    </div>
  );
}

/**
 * What a source's catalogue came to, in one line under its row: the count
 * it offers and, when the reader dropped entries, how many and why (the
 * reader's sentences, behind a disclosure). A source still reading or one
 * that failed says so in the same place, in the failure's own words.
 */
function SourceOutcome({ read }: { readonly read: SourceRead | undefined }) {
  if (read === undefined) return null;
  const { state } = read;
  switch (state.kind) {
    case "reading":
      return <p className="stg:text-xs stg:text-muted-foreground">Reading…</p>;
    case "failed":
      return <p className="stg:text-xs stg:text-destructive">cannot be read: {state.error.message}</p>;
    case "ready": {
      const offered = state.opened.marketplace.plugins.length;
      const dropped = state.opened.warnings;
      const offers = offered === 1 ? "Offers 1 plugin" : `Offers ${offered} plugins`;
      return (
        <>
          {dropped.length === 0 ? (
            <p className="stg:text-xs stg:text-muted-foreground">{offers}.</p>
          ) : (
            <details className="stg:text-xs stg:text-muted-foreground">
              <summary className="stg:cursor-pointer">
                {offers}; {dropped.length === 1 ? "1 entry it lists" : `${dropped.length} entries it lists`} cannot be installed from here.
              </summary>
              <ul className="stg:mt-1 stg:list-disc stg:flex stg:flex-col stg:gap-1 stg:pl-5">
                {dropped.map((warning, index) => (
                  <li key={`${warning.kind}:${index}`}>{warning.message}</li>
                ))}
              </ul>
            </details>
          )}
          <UnreadLists files={state.opened.otherFiles ?? []} />
        </>
      );
    }
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

/** The repository's other plugin lists, for a source added before Add source asked which to read. */
function UnreadLists({ files }: { readonly files: readonly MarketplaceFileSummary[] }) {
  if (files.length === 0) return null;
  return (
    <p className="stg:text-xs stg:text-muted-foreground">
      Not shown: {files.map(describeMarketplaceFile).join("; ")}. To read another list, remove this source and add it again.
    </p>
  );
}

function AddSourceForm({ add }: { readonly add: ManageSourcesDialogProps["add"] }) {
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<readonly MarketplaceFileSummary[]>([]);
  const [file, setFile] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<{ readonly kind: "refusal" | "added"; readonly text: string } | null>(null);
  const hintId = `${useId()}-source-hint`;

  // The lists belong to the repository they were read from: another one is asked afresh.
  const changeSource = (next: string) => {
    setSource(next);
    setChoices([]);
    setFile(undefined);
  };

  // One button, after whatever it waits on: the fields, or the lists once they are asked about.
  const asking = choices.length > 0;
  const submit = (
    <Button type="submit" variant="outline" size="sm" disabled={busy || source.trim() === "" || (asking && file === undefined)}>
      {busy ? "Reading…" : "Add source"}
    </Button>
  );

  return (
    <form
      className="stg:flex stg:flex-col stg:gap-2"
      aria-label="Add a source"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setMessage(null);
        void add(source, name, file).then((outcome) => {
          setBusy(false);
          if (outcome.ok) {
            changeSource("");
            setName("");
            setMessage({ kind: "added", text: `Added source '${outcome.name}'.` });
          } else if (outcome.choices !== undefined) {
            setChoices(outcome.choices);
            setFile(undefined);
          } else {
            setMessage({ kind: "refusal", text: outcome.message });
          }
        });
      }}
    >
      <div className="stg:flex stg:flex-col stg:gap-2 stg:sm:flex-row stg:sm:items-end">
        <Field label="GitHub repository" className="stg:flex-1">
          <TextInput
            value={source}
            onChange={(event) => changeSource(event.target.value)}
            placeholder="owner/repo or https://github.com/owner/repo"
            aria-describedby={hintId}
          />
        </Field>
        <Field label="Name (optional)" className="stg:sm:w-48">
          <TextInput  value={name} onChange={(event) => setName(event.target.value)} placeholder="the catalogue's own name" />
        </Field>
        {!asking && submit}
      </div>
      <p id={hintId} className="stg:text-xs stg:text-muted-foreground">
        A source is {GITHUB_SOURCE_SHAPE}. It is read before it is added, and takes the name its marketplace file gives
        itself unless you choose one.
      </p>
      {asking && (
        <>
          <ListChoice choices={choices} chosen={file} disabled={busy} onChoose={setFile} />
          <div>{submit}</div>
        </>
      )}
      {message && (
        <p role={message.kind === "refusal" ? "alert" : "status"} className={cn("stg:text-xs", message.kind === "refusal" ? "stg:text-destructive" : "stg:text-muted-foreground")}>
          {message.text}
        </p>
      )}
    </form>
  );
}

/**
 * Which of the repository's plugin lists to read. Nothing is chosen for the
 * person; the first list takes the focus Add source gave up when it moved below them, so
 * the question is where the keyboard and a screen reader already are.
 */
function ListChoice({
  choices,
  chosen,
  disabled,
  onChoose,
}: {
  readonly choices: readonly MarketplaceFileSummary[];
  readonly chosen: string | undefined;
  readonly disabled: boolean;
  readonly onChoose: (path: string) => void;
}) {
  const group = useId();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), [choices]);
  const firstReadable = choices.find((choice) => choice.plugins !== undefined)?.path;

  return (
    <fieldset className={cn(UNSTYLED_FIELDSET, "stg:flex stg:flex-col stg:gap-2")} disabled={disabled}>
      <legend className="stg:mb-2 stg:p-0 stg:text-sm stg:text-foreground">
        This repository has {choices.length} plugin lists, and they offer different plugins. Which one do you want?
      </legend>
      {choices.map((choice) => (
        <label key={choice.path} className="stg:flex stg:items-start stg:gap-2 stg:text-sm stg:text-foreground">
          <Radio
            ref={choice.path === firstReadable ? first : undefined}
            className="stg:mt-0.5"
            name={group}
            value={choice.path}
            checked={chosen === choice.path}
            disabled={choice.plugins === undefined}
            onChange={() => onChoose(choice.path)}
          />
          <span className="stg:min-w-0">
            {MARKETPLACE_DIALECT_NAMES[choice.dialect]}&apos;s list, {marketplaceFileOffer(choice)}
            <span className="stg:block stg:font-mono stg:text-xs stg:break-all stg:text-muted-foreground">{choice.path}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** How a source is named in a list row: "built in" for the official catalogue, the repository for a GitHub one, with the list chosen in it. */
export function describeSource(source: MarketplaceSource): string {
  switch (source.type) {
    case "official":
      return "built in";
    case "github":
      return source.file === undefined ? describeGitHubSource(source) : `${describeGitHubSource(source)}, reading ${source.file}`;
    default: {
      const exhaustive: never = source;
      return exhaustive;
    }
  }
}
