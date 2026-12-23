"use client";

/**
 * The agent's Variables editor: the Add variable form, and while it is open
 * an Edit and a Remove on each variable the agent declares itself (a
 * plugin's stay as they are). Edit opens the same form filled; Remove
 * saves at once, a new version, as the Hooks list does.
 *
 * The form asks a name a program reads (capitals, digits and underscores),
 * what it's for, and whether it is a secret or a setting. A secret is never
 * kept on the agent: the person's own value, when given, is saved in their
 * My vault under the name first, and the agent is saved only once that
 * worked. A setting's value is written on the agent. "It can run without
 * this" marks it optional.
 *
 * Every save writes one variable into the agent's whole map and keeps the
 * others as they are, a setting's value included (stigmer#4021).
 *
 * Pinned by `../__tests__/AgentDetailView.envVars.test.tsx`.
 */

import { useId, useState } from "react";
import type { EnvVarDeclaration } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { Button } from "../../button/Button.js";
import {
  Checkbox,
  ChoiceGroup,
  Field,
  FieldError,
  TextInput,
} from "../../internal/form/index.js";
import { serverSentence } from "../../internal/server-words.js";
import { useMyVault } from "../../vault/useMyVault.js";
import { EditorFoot, type SaveTrouble } from "./EditorFoot.js";

/** One variable as the form holds it. */
export interface VariableDraft {
  readonly name: string;
  readonly description: string;
  readonly secret: boolean;
  /** A secret's value for My vault (never shown back), or a setting's value. */
  readonly value: string;
  readonly optional: boolean;
}

/** What a declaration on the wire takes: every field, so a save keeps them. */
export interface VariableWrite {
  readonly isSecret?: boolean;
  readonly description?: string;
  readonly optional?: boolean;
  readonly value?: string;
}

export const NEW_VARIABLE: VariableDraft = {
  name: "",
  description: "",
  secret: true,
  value: "",
  optional: false,
};

/** The draft a stored declaration opens as. A secret's value is never read back. */
export function variableDraftOf(
  name: string,
  declaration: EnvVarDeclaration,
): VariableDraft {
  return {
    name,
    description: declaration.description,
    secret: declaration.isSecret,
    value: declaration.isSecret ? "" : declaration.value,
    optional: declaration.optional,
  };
}

/** A declaration as written, its empty fields left out. */
function writeOf(declaration: {
  isSecret: boolean;
  description: string;
  optional: boolean;
  value: string;
}): VariableWrite {
  return {
    ...(declaration.isSecret ? { isSecret: true } : {}),
    ...(declaration.description !== ""
      ? { description: declaration.description }
      : {}),
    ...(declaration.optional ? { optional: true } : {}),
    ...(!declaration.isSecret && declaration.value !== ""
      ? { value: declaration.value }
      : {}),
  };
}

/**
 * The agent's whole map after one change: `was` is the name being changed
 * (null to add), `draft` what it becomes (null to remove). Every other
 * declaration is written whole. `undefined` when nothing is left.
 */
export function envWith(
  env: Readonly<Record<string, EnvVarDeclaration>>,
  was: string | null,
  draft: VariableDraft | null,
): Record<string, VariableWrite> | undefined {
  const next: Record<string, VariableWrite> = {};
  for (const [name, declaration] of Object.entries(env)) {
    if (name !== was) next[name] = writeOf(declaration);
  }
  if (draft !== null) {
    next[draft.name.trim()] = writeOf({
      isSecret: draft.secret,
      description: draft.description.trim(),
      optional: draft.optional,
      value: draft.value,
    });
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** What's wrong with the name, or `null`. */
export function variableNameProblem(
  name: string,
  taken: readonly string[],
): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "Give it a name.";
  if (!/^[A-Z_][A-Z0-9_]*$/.test(trimmed))
    return "Use capitals, digits and underscores, starting with a capital or an underscore.";
  if (taken.includes(trimmed))
    return `This agent already has a variable named ${trimmed}.`;
  return null;
}

/** Props for {@link VariableForm}. */
export interface VariableFormProps {
  /** The organization whose My vault a secret's value is saved in. */
  readonly org: string;
  readonly initial: VariableDraft;
  /** The name being changed, or null for a new one. */
  readonly editing: string | null;
  /** Every other name the agent declares. */
  readonly taken: readonly string[];
  /** How many variables stay as they are, for the line on top when adding. */
  readonly others: number;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
  /** Saves the agent; resolves `true` when it saved. */
  readonly onSave: (draft: VariableDraft) => Promise<boolean>;
  readonly onCancel: () => void;
}

/** The Add variable form, or the same form filled to change one. */
export function VariableForm({
  org,
  initial,
  editing,
  taken,
  others,
  busy,
  trouble,
  onSave,
  onCancel,
}: VariableFormProps) {
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const [vaultFailed, setVaultFailed] = useState<string | null>(null);
  const { secretNames, setSecrets, isMutating } = useMyVault(
    org !== "" ? org : null,
  );
  const kindId = useId();
  const set = (patch: Partial<VariableDraft>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const problem = variableNameProblem(draft.name, taken);
  const held = secretNames.has(draft.name.trim());
  const working = busy || isMutating;

  const submit = async () => {
    setTried(true);
    if (problem !== null) return;
    setVaultFailed(null);
    if (draft.secret && draft.value !== "") {
      try {
        await setSecrets({
          [draft.name.trim()]: {
            value: draft.value,
            ...(draft.description.trim() !== ""
              ? { description: draft.description.trim() }
              : {}),
          },
        });
      } catch (err) {
        setVaultFailed(serverSentence(err));
        return;
      }
    }
    await onSave(draft);
  };

  return (
    <div className="stg:flex stg:flex-col stg:gap-3 stg:rounded-lg stg:border stg:border-border stg:p-3">
      {editing === null && others > 0 && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{`${others} ${others === 1 ? "variable" : "variables"} above stay as they are.`}</p>
      )}
      <Field
        label="Name"
        hint="Capitals and underscores, as a program reads it."
        error={tried ? (problem ?? undefined) : undefined}
      >
        <TextInput
          value={draft.name}
          onChange={(event) => set({ name: event.target.value })}
          className="stg:font-mono"
          spellCheck={false}
          autoCapitalize="characters"
        />
      </Field>
      <Field label="What it's for" hint="Shown to whoever is asked for it.">
        <TextInput
          value={draft.description}
          onChange={(event) => set({ description: event.target.value })}
        />
      </Field>
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <span
          id={kindId}
          className="stg:text-xs stg:font-medium stg:text-foreground"
        >
          Kind
        </span>
        <ChoiceGroup
          aria-labelledby={kindId}
          size="xs"
          value={draft.secret ? "secret" : "setting"}
          onChange={(kind) => set({ secret: kind === "secret", value: "" })}
          options={[
            { value: "secret" as const, label: "Secret" },
            { value: "setting" as const, label: "Setting" },
          ]}
          className="stg:self-start"
        />
        <span className="stg:text-xs stg:text-muted-foreground">
          A secret is never kept on the agent. A setting is a fixed value
          written here, such as a report format.
        </span>
      </div>
      {draft.secret ? (
        <Field
          label="Your value"
          optional
          hint="Saved in your My vault under this name, so your conversations find it. Each teammate who runs it adds their own, or a conversation names a shared vault."
          error={
            vaultFailed !== null
              ? `Couldn't save it in your My vault. ${vaultFailed} Nothing was saved.`
              : undefined
          }
        >
          <TextInput
            type="password"
            autoComplete="off"
            value={draft.value}
            onChange={(event) => set({ value: event.target.value })}
            placeholder={held ? "Already in your My vault" : undefined}
          />
        </Field>
      ) : (
        <Field label="Value" optional>
          <TextInput
            value={draft.value}
            onChange={(event) => set({ value: event.target.value })}
          />
        </Field>
      )}
      <label className="stg:flex stg:items-center stg:gap-2 stg:text-sm stg:text-foreground">
        <Checkbox
          checked={draft.optional}
          onChange={(event) => set({ optional: event.target.checked })}
        />
        It can run without this
      </label>
      <EditorFoot
        submitLabel={editing === null ? "Add variable" : "Save variable"}
        onSubmit={() => void submit()}
        onCancel={onCancel}
        busy={working}
        trouble={trouble}
      />
    </div>
  );
}

/** The row acts while the editor is open: Edit and Remove. */
export function VariableActs({
  name,
  onEdit,
  onRemove,
  busy,
}: {
  readonly name: string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly busy: boolean;
}) {
  return (
    <div className="stg:flex stg:shrink-0 stg:gap-2">
      <Button
        variant="outline"
        size="xs"
        onClick={onEdit}
        disabled={busy}
        aria-label={`Edit ${name}`}
      >
        Edit
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={onRemove}
        disabled={busy}
        aria-label={`Remove ${name}`}
      >
        Remove
      </Button>
    </div>
  );
}

/** A removal the server refused, under the list. */
export function VariableListTrouble({
  trouble,
}: {
  readonly trouble: SaveTrouble;
}) {
  return (
    <FieldError>
      {trouble.kind === "stale"
        ? "Not saved: this agent changed since you opened it. It has been read again; try again."
        : trouble.kind === "conflict"
          ? "Not saved: this agent kept changing while your edit was saved. Try it again."
          : trouble.message}
    </FieldError>
  );
}
