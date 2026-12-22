"use client";

// New agent, one page: what it should do (the brief, on the same writing
// surface as the agent's instructions), the examples it can start from, its
// name with the web address and one-line description that fill themselves
// in, who can use it, and what it starts with beside them. Create makes it
// with create, never apply, so nothing that exists is written over: a taken
// name names the agent that has it (only when the person can see it), a
// refusal says nothing was made, and no answer says it may have been made
// and that pressing Create again can't make a second one. Cancel asks first
// when something was written.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ResourceRef } from "@stigmer/client";
import {
  classifyError,
  getErrorReason,
  type ErrorCategory,
} from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import type { RenderLink } from "../../button/LinkButton.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { toast } from "../../feedback/toast.js";
import {
  DialogFooter,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import {
  ChoiceGroup,
  FIELD_LABEL_CLASSES,
  FieldError,
  FieldHint,
  TextInput,
  fieldControlClasses,
} from "../../internal/form/index.js";
import { isNameTaken } from "../../internal/name-taken.js";
import { generateSlug } from "../../internal/slug.js";
import { SpinnerIcon } from "../../internal/SpinnerIcon.js";
import { Notice } from "../../internal/surface/Notice.js";
import { BriefEditor } from "../brief/BriefEditor.js";
import { BriefEditorDialog } from "../brief/BriefEditorDialog.js";
import {
  createInitialWizardData,
  type AgentWizardData,
} from "../steps/types.js";
import { useCreateAgent } from "../useCreateAgent.js";
import { buildAgentInput } from "./build-agent-input.js";
import { NewAgentExamples, type AgentExample } from "./NewAgentExamples.js";
import { NewAgentTaken } from "./NewAgentTaken.js";
import { WhatItStartsWith } from "./WhatItStartsWith.js";
import {
  BRIEF_MIN_CHARS,
  firstSentence,
  isWebAddress,
  nextFreeName,
  suggestWebAddress,
} from "./new-agent-words.js";

/** Result passed to `onComplete` after successful agent creation. */
export interface AgentCreationResult {
  /** The created agent's organization, by the id it is stored under. */
  readonly org: string;
  /** Agent slug (for URL construction). */
  readonly slug: string;
  /** Agent display name. */
  readonly name: string;
}

/** Props for {@link NewAgentForm}. */
export interface NewAgentFormProps {
  /** The organization the agent is made in, by id. */
  readonly org: string;
  /** The organization's slug, the address's first part ("acme/"). */
  readonly orgSlug: string;
  /** The organization's name, as the page says it ("Everyone in Acme"). */
  readonly orgName: string;
  /** What the page starts with: a template's or an embedder's data. Read once. */
  readonly initialData?: Partial<AgentWizardData>;
  /** The examples it offers; none drawn when empty. */
  readonly examples: readonly AgentExample[];
  readonly onComplete: (result: AgentCreationResult) => void;
  /** Leaves the page; asked first when something was written. No Cancel when absent. */
  readonly onCancel?: () => void;
  /** An agent's address, for "Open it" on a taken name. */
  readonly agentHref?: (ref: ResourceRef) => string;
  /** The agents list, for "your agents" when Stigmer didn't answer. */
  readonly listHref?: string;
  readonly renderLink?: RenderLink;
  readonly className?: string;
}

/** Where the one-line description comes from: the brief's first sentence, the example, or the person. */
type LineSource = "sentence" | "example" | "person";

/** A create refused for its name: the address, and the agent that has it when the person can see it. */
interface Taken {
  readonly slug: string;
  readonly agent: Agent | null;
  /** The person wrote the address, so a new name alone can't free it. */
  readonly own: boolean;
}

/**
 * A failure that is a definite refusal: the server answered no, so nothing
 * was made. Any other failure (no answer, a dropped connection, a timeout, an
 * error after the request went out) may have made the agent.
 */
const REFUSED: ReadonlySet<ErrorCategory> = new Set([
  "validation",
  "permission",
  "auth",
  "not-found",
]);

/** What Create found missing, each said under its field. */
interface Problems {
  readonly brief?: string;
  readonly name?: string;
  readonly address?: string;
}

const ADDRESS_RULE =
  "Give it a web address: small letters, numbers and hyphens, starting with a letter.";
const BRIEF_PLACEHOLDER =
  "For example: Review each month's ledger, flag any expense that looks unusual, and ask me before changing anything.";
const LINE_HINT_END = "It's what people see in the agents list.";
const LINK =
  "stg:cursor-pointer stg:border-0 stg:bg-transparent stg:p-0 stg:text-inherit stg:underline stg:decoration-border stg:underline-offset-4 stg:hover:decoration-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:rounded-sm stg:disabled:cursor-not-allowed stg:disabled:opacity-50";
/** A name the server holds back after it was given up, which the page says as taken without saying whose. */
const SLUG_RESERVED = "SLUG_RESERVED";

/** The page's data at mount: defaults, then what it was given; a name given without an address keeps following the name. */
function startingData(
  initialData: Partial<AgentWizardData> | undefined,
): AgentWizardData {
  return { ...createInitialWizardData(), ...initialData };
}

/**
 * New agent as one page.
 *
 * @internal
 */
export function NewAgentForm({
  org,
  orgSlug,
  orgName,
  initialData,
  examples,
  onComplete,
  onCancel,
  agentHref,
  listHref,
  renderLink,
  className,
}: NewAgentFormProps) {
  const stigmer = useStigmer();
  const { create, isCreating } = useCreateAgent();
  // initialData is read once, at mount, as the wizard read it.
  const [start] = useState(() => startingData(initialData));

  const [data, setData] = useState<AgentWizardData>(start);
  const [lineSource, setLineSource] = useState<LineSource>(
    start.description !== "" ? "person" : "sentence",
  );
  const [example, setExample] = useState<string | null>(null);
  const [addressOpen, setAddressOpen] = useState(start.slugTouched);
  const [problems, setProblems] = useState<Problems>({});
  const [taken, setTaken] = useState<Taken | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);

  const ids = {
    brief: useId(),
    briefLabel: useId(),
    briefHelp: useId(),
    briefProblem: useId(),
    name: useId(),
    nameNote: useId(),
    address: useId(),
    addressProblem: useId(),
    line: useId(),
    lineHint: useId(),
    who: useId(),
  };

  // The address follows the name until the person writes one.
  const madeAddress = generateSlug(data.name);
  const slug = data.slugTouched ? data.slug : madeAddress;
  const nameMakesNoAddress =
    data.name.trim() !== "" && !data.slugTouched && !isWebAddress(madeAddress);
  const showAddress = addressOpen || nameMakesNoAddress;
  // A taken address the person wrote is said under it: a new name can't free it.
  const takenAddress =
    taken !== null && taken.agent === null && taken.own
      ? `${orgSlug}/${taken.slug} is taken. Choose another address.`
      : undefined;
  const takenName = taken !== null && takenAddress === undefined;
  const addressProblem =
    problems.address ??
    takenAddress ??
    (nameMakesNoAddress ? ADDRESS_RULE : undefined);
  // The line follows the brief's first sentence until an example or the person gives one.
  const line =
    lineSource === "sentence"
      ? firstSentence(data.instructions)
      : data.description;
  const showLine = line !== "" || lineSource !== "sentence";
  const written = data.instructions.trim() !== "" || data.name.trim() !== "";
  const noAnswer = failure !== null && !REFUSED.has(classifyError(failure));

  const update = useCallback((partial: Partial<AgentWizardData>) => {
    setData((current) => ({ ...current, ...partial }));
    setFailure(null);
  }, []);

  const changeBrief = (instructions: string) => {
    update({ instructions });
    setProblems((current) => ({ ...current, brief: undefined }));
  };
  const changeName = (name: string) => {
    update({ name });
    setProblems((current) => ({
      ...current,
      name: undefined,
      address: undefined,
    }));
    setTaken(null);
  };
  const changeAddress = (address: string) => {
    update({ slug: address, slugTouched: true });
    // Once written in, the field stays open, even where it opened by itself.
    setAddressOpen(true);
    setProblems((current) => ({ ...current, address: undefined }));
    setTaken(null);
  };
  // The next free name, with the address following it again: the address that was taken goes with the old name.
  const useNextName = (name: string) => {
    changeName(name);
    update({ slug: "", slugTouched: false });
    setAddressOpen(false);
  };
  const changeLine = (description: string) => {
    update({ description });
    setLineSource("person");
  };

  const pick = (picked: AgentExample) => {
    const before = { data, lineSource, example, addressOpen };
    setData({
      ...data,
      name: picked.data.name ?? "",
      slug: "",
      slugTouched: false,
      description: picked.data.description ?? "",
      instructions: picked.data.instructions ?? "",
      disallowedTools: picked.data.disallowedTools ?? [],
    });
    setLineSource("example");
    setExample(picked.name);
    setAddressOpen(false);
    setProblems({});
    setTaken(null);
    setFailure(null);
    if (written) {
      toast(`${picked.name} replaced what you wrote.`, {
        action: {
          label: "Undo",
          onClick: () => {
            setData(before.data);
            setLineSource(before.lineSource);
            setExample(before.example);
            setAddressOpen(before.addressOpen);
          },
        },
      });
    }
  };

  const clearExample = () => {
    setData({
      ...data,
      name: "",
      slug: "",
      slugTouched: false,
      description: "",
      instructions: "",
      disallowedTools: start.disallowedTools,
    });
    setLineSource("sentence");
    setExample(null);
    setAddressOpen(false);
    setTaken(null);
    setFailure(null);
  };

  const submit = async () => {
    const found: Problems = {
      ...(data.instructions.trim().length < BRIEF_MIN_CHARS && {
        brief: "Say what it should do, in a sentence or more.",
      }),
      ...(data.name.trim() === ""
        ? { name: "Give it a name." }
        : !isWebAddress(slug)
          ? { address: ADDRESS_RULE }
          : {}),
    };
    setProblems(found);
    setTaken(null);
    setFailure(null);
    if (found.address !== undefined) setAddressOpen(true);
    if (Object.keys(found).length > 0) return;

    const input = buildAgentInput(org, { ...data, slug, description: line });
    try {
      const agent = await create(input);
      onComplete({
        org: agent.metadata?.org ?? org,
        slug: agent.metadata?.slug ?? slug,
        name: agent.metadata?.name ?? input.name,
      });
    } catch (error) {
      if (isNameTaken(error)) {
        // One read of that address, only after the refusal: the agent is named only when the person can see it.
        let holder: Agent | null = null;
        const reserved = getErrorReason(error)?.reason === SLUG_RESERVED;
        if (!reserved) {
          try {
            holder = await stigmer.agent.getByReference({ org, slug });
          } catch {
            holder = null;
          }
        }
        setTaken({ slug, agent: holder, own: data.slugTouched });
        return;
      }
      setFailure(error instanceof Error ? error : new Error(String(error)));
    }
  };

  // Back to the name once Create has let go of it (it is disabled while creating).
  useEffect(() => {
    if (taken === null) return;
    if (taken.own && taken.agent === null) addressRef.current?.focus();
    else nameRef.current?.focus();
  }, [taken]);

  const cancel = () => {
    if (written) setLeaving(true);
    else onCancel?.();
  };

  const nameDescribedBy =
    problems.name !== undefined || takenName ? ids.nameNote : undefined;

  // The parts after the name sit after What it starts with on a phone, and under the name beside it on a desktop.
  const after = "stg:order-2 stg:lg:order-none";

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className={cn(
        "stg:flex stg:flex-col stg:gap-6 stg:lg:flex-row stg:lg:items-start stg:lg:gap-8",
        className,
      )}
    >
      <div className="stg:contents stg:lg:flex stg:lg:min-w-0 stg:lg:flex-1 stg:lg:flex-col stg:lg:gap-6">
        <div className="stg:flex stg:flex-col stg:gap-2">
          <label
            id={ids.briefLabel}
            htmlFor={ids.brief}
            className="stg:text-base stg:font-semibold stg:text-foreground"
          >
            What should it do?
          </label>
          <BriefEditor
            id={ids.brief}
            labelledBy={ids.briefLabel}
            describedBy={[
              problems.brief !== undefined ? ids.briefProblem : undefined,
              ids.briefHelp,
            ]
              .filter(Boolean)
              .join(" ")}
            value={data.instructions}
            onChange={changeBrief}
            placeholder={BRIEF_PLACEHOLDER}
            invalid={problems.brief !== undefined}
            readOnly={isCreating}
            className="stg:min-h-40"
          />
          {problems.brief !== undefined && (
            <FieldError id={ids.briefProblem}>{problems.brief}</FieldError>
          )}
          <div className="stg:flex stg:flex-wrap stg:items-baseline stg:justify-between stg:gap-x-4 stg:gap-y-1">
            <FieldHint id={ids.briefHelp}>
              Write it as you&apos;d brief a new colleague. A line that starts
              with ## is a heading.
            </FieldHint>
            <button
              type="button"
              className={cn(LINK, "stg:text-xs stg:text-muted-foreground")}
              onClick={() => setEditorOpen(true)}
              disabled={isCreating}
            >
              Open the full editor
            </button>
          </div>
        </div>

        <NewAgentExamples
          examples={examples}
          picked={example}
          written={written}
          onPick={pick}
          onClear={clearExample}
        />

        <div className="stg:flex stg:flex-col stg:gap-2">
          <label htmlFor={ids.name} className={FIELD_LABEL_CLASSES}>
            Name
          </label>
          <TextInput
            ref={nameRef}
            id={ids.name}
            value={data.name}
            onChange={(event) => changeName(event.target.value)}
            placeholder="Month-end reviewer"
            invalid={problems.name !== undefined || takenName}
            aria-describedby={nameDescribedBy}
            disabled={isCreating}
            autoComplete="off"
          />
          {problems.name !== undefined && (
            <FieldError id={ids.nameNote}>{problems.name}</FieldError>
          )}
          {takenName && taken?.agent === null && (
            <FieldError
              id={ids.nameNote}
            >{`${orgSlug}/${taken.slug} is taken. Choose another name.`}</FieldError>
          )}
          {taken?.agent && (
            <NewAgentTaken
              id={ids.nameNote}
              orgName={orgName}
              agent={taken.agent}
              href={agentHref?.({ org, slug: taken.slug })}
              renderLink={renderLink}
              nextName={nextFreeName(data.name)}
              onUseNext={() => useNextName(nextFreeName(data.name))}
            />
          )}
          {data.name.trim() === "" ? (
            <FieldHint>Its web address comes from its name.</FieldHint>
          ) : (
            // A taken name's answer names the address itself, as drawn.
            !showAddress &&
            taken === null && (
              <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
                <span className="stg:font-mono">
                  {orgSlug}/{slug}
                </span>{" "}
                ·{" "}
                <button
                  type="button"
                  className={LINK}
                  onClick={() => setAddressOpen(true)}
                  disabled={isCreating}
                >
                  Change
                </button>
              </p>
            )
          )}
        </div>

        {showAddress && (
          <div className="stg:flex stg:flex-col stg:gap-2">
            <label
              htmlFor={ids.address}
              className={cn(FIELD_LABEL_CLASSES, "stg:text-xs")}
            >
              Web address
            </label>
            <div
              className={cn(
                fieldControlClasses({ invalid: addressProblem !== undefined }),
                "stg:flex stg:items-center stg:gap-0 stg:font-mono",
              )}
            >
              <span className="stg:text-foreground">{orgSlug}/</span>
              <TextInput
                ref={addressRef}
                id={ids.address}
                appearance="bare"
                value={
                  data.slugTouched
                    ? data.slug
                    : isWebAddress(madeAddress)
                      ? madeAddress
                      : ""
                }
                onChange={(event) => changeAddress(event.target.value)}
                placeholder={
                  suggestWebAddress(data.name) || "month-end-reviewer"
                }
                aria-describedby={
                  addressProblem !== undefined ? ids.addressProblem : undefined
                }
                aria-invalid={addressProblem !== undefined || undefined}
                disabled={isCreating}
                autoComplete="off"
                spellCheck={false}
                className="stg:min-w-0 stg:flex-1 stg:font-mono"
              />
            </div>
            {addressProblem !== undefined && (
              <FieldError id={ids.addressProblem}>{addressProblem}</FieldError>
            )}
          </div>
        )}

        {showLine && (
          <div className="stg:flex stg:flex-col stg:gap-2">
            <label htmlFor={ids.line} className={FIELD_LABEL_CLASSES}>
              In one line
            </label>
            <TextInput
              id={ids.line}
              value={line}
              onChange={(event) => changeLine(event.target.value)}
              aria-describedby={ids.lineHint}
              disabled={isCreating}
            />
            <FieldHint id={ids.lineHint}>
              {lineSource === "sentence"
                ? `Filled from your first sentence. ${LINE_HINT_END}`
                : lineSource === "example"
                  ? `The example's own line. ${LINE_HINT_END}`
                  : LINE_HINT_END}
            </FieldHint>
          </div>
        )}

        <div className={cn("stg:flex stg:flex-col stg:gap-2", after)}>
          <span id={ids.who} className={FIELD_LABEL_CLASSES}>
            Who can use it
          </span>
          <ChoiceGroup
            variant="list"
            aria-labelledby={ids.who}
            value={data.visibility}
            onChange={(visibility) => update({ visibility })}
            disabled={isCreating}
            options={[
              {
                value: ApiResourceVisibility.visibility_org,
                label: `Everyone in ${orgName}`,
                description:
                  "It shows in their agents list, and they can start sessions with it.",
              },
              {
                value: ApiResourceVisibility.visibility_private,
                label: "Only you, until you share it",
                description:
                  "For one you're still working on. Share it from its page when it's ready.",
              },
            ]}
          />
        </div>

        {failure !== null && (
          <div className={after}>
            {noAnswer ? (
              <Notice
                tone="failed"
                role="alert"
                headline="Stigmer didn't answer, so this may have been made."
              >
                <p className="stg:m-0 stg:text-muted-foreground">
                  Look in{" "}
                  {listHref !== undefined ? (
                    renderLink ? (
                      renderLink({
                        href: listHref,
                        className: LINK,
                        children: "your agents",
                      })
                    ) : (
                      <a href={listHref} className={LINK}>
                        your agents
                      </a>
                    )
                  ) : (
                    "your agents"
                  )}
                  , or press Create agent again. It can&apos;t make a second
                  one: if this one was made, you&apos;ll see that the name is
                  taken.
                </p>
              </Notice>
            ) : (
              <ErrorMessage
                error={failure}
                title="Couldn't create the agent."
                comfort="Nothing was made. What you wrote is still here."
              />
            )}
          </div>
        )}

        <div className={cn("stg:flex stg:items-center stg:gap-2", after)}>
          <Button
            type="submit"
            disabled={isCreating}
            aria-busy={isCreating || undefined}
            icon={isCreating ? <SpinnerIcon size={14} /> : undefined}
          >
            {isCreating ? "Creating…" : "Create agent"}
          </Button>
          {onCancel !== undefined && (
            <Button
              type="button"
              variant="outline"
              onClick={cancel}
              disabled={isCreating}
            >
              Cancel
            </Button>
          )}
        </div>
      </div>

      <div className="stg:order-1 stg:lg:order-none stg:lg:w-80 stg:lg:shrink-0">
        <WhatItStartsWith data={data} fromExample={example !== null} />
      </div>

      <BriefEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        value={data.instructions}
        onChange={changeBrief}
        context="New agent"
        title="What should it do?"
        status="Not created yet"
        placeholder={BRIEF_PLACEHOLDER}
      />

      <DialogShell open={leaving} onOpenChange={setLeaving} width="sm">
        <DialogHeader
          title="Leave without creating?"
          description="What you wrote isn't saved anywhere, so leaving loses it."
          hideClose
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onCancel?.()}>
            Leave
          </Button>
          <Button onClick={() => setLeaving(false)} data-autofocus="">
            Keep writing
          </Button>
        </DialogFooter>
      </DialogShell>
    </form>
  );
}
