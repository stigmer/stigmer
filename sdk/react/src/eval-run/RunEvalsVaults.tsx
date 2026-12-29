"use client";

/**
 * Run evals' Keys: the organization's shared vaults as a list to tick,
 * each saying what it holds of what the agent's runs need ("Holds
 * LEDGER_API_TOKEN", "Holds no key this agent needs"), and numbered in the
 * order they were ticked once more than one is, because the first that
 * holds a key wins. My vault is never offered: an eval run reads shared
 * vaults only (`EvalRunSpec.vaults`). The run reads them in the order of
 * `value`; ticking adds a vault last, unticking takes it out.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
import { useMemo } from "react";
import type { ResourceRef } from "@stigmer/client";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { Checkbox } from "../internal/form/index.js";
import { isMyVault, useVaultList } from "../vault/useVaultList.js";

/** Props for {@link RunEvalsVaults}. */
export interface RunEvalsVaultsProps {
  /** Organization id the vaults are listed from. */
  readonly org: string;
  /** The vaults ticked, in the order the run reads them. */
  readonly value: readonly ResourceRef[];
  /** Called with the new order when a vault is ticked or unticked. */
  readonly onChange: (refs: ResourceRef[]) => void;
  /** What a vault's row says it holds; empty for no line. */
  readonly heldOf: (vault: Vault) => string;
  readonly disabled?: boolean;
}

export function RunEvalsVaults({ org, value, onChange, heldOf, disabled = false }: RunEvalsVaultsProps) {
  const { vaults, isLoading } = useVaultList(org);
  const shared = useMemo(() => vaults.filter((vault) => !isMyVault(vault)), [vaults]);
  if (isLoading && shared.length === 0) {
    return <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">Loading vaults…</p>;
  }
  if (shared.length === 0) {
    return <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">No shared vaults yet.</p>;
  }
  return (
    <div role="group" aria-label="Vaults" className="stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border">
      {shared.map((vault) => {
        const slug = vault.metadata?.slug ?? "";
        const name = vault.metadata?.name || slug;
        const at = value.findIndex((ref) => ref.slug === slug);
        const held = heldOf(vault);
        return (
          <label key={slug} className="stg:flex stg:cursor-pointer stg:items-start stg:gap-3 stg:px-4 stg:py-3">
            <Checkbox
              checked={at >= 0}
              disabled={disabled}
              onChange={(event) =>
                onChange(event.target.checked ? [...value, { org, slug }] : value.filter((ref) => ref.slug !== slug))
              }
              className="stg:mt-0.5"
            />
            <span className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5">
              <span className="stg:flex stg:items-center stg:gap-2 stg:text-sm stg:font-medium stg:text-foreground">
                {name}
                {at >= 0 && value.length > 1 && (
                  <span
                    aria-label={`read ${ordinalOf(at + 1)}`}
                    className="stg:rounded stg:border stg:border-border stg:px-1.5 stg:text-xs stg:font-normal stg:text-muted-foreground"
                  >
                    {at + 1}
                  </span>
                )}
              </span>
              {held !== "" && <span className="stg:break-words stg:text-xs stg:text-muted-foreground">{held}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** "first", "second", "third", then "4th". */
function ordinalOf(n: number): string {
  return ["first", "second", "third"][n - 1] ?? `${n}th`;
}
