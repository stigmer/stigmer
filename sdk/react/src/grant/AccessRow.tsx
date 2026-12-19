"use client";

/**
 * One grantee in an access list: who (a person or a team), the roles they
 * hold, and the remove control for callers who may grant access.
 *
 * Shared by the resource access list and a team's member list so a
 * grantee reads the same everywhere. Every role the grantee holds is
 * shown, and remove revokes them all (`useShareFlow().revoke`): a row that
 * showed one role and removed one would survive its own removal. A row the
 * SDK cannot name as a grantee (a structural principal, an unknown kind)
 * is shown without a remove control rather than revoked by guesswork.
 * A person is named by the people lists' one rule (`personLabel`): the
 * email beneath the name only when it differs from it.
 */
import { useCallback } from "react";
import type { PrincipalAccess } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { granteeFromView, type Grantee } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { IconButton } from "../button/IconButton.js";
import { GranteeAvatar } from "./GranteeAvatar.js";
import { PermissionGate } from "./PermissionGate.js";
import { personLabel } from "./person-label.js";

/** Props for {@link AccessRow}. */
export interface AccessRowProps {
  readonly entry: PrincipalAccess;
  /** The resource whose `can_grant_access` gates the remove control. */
  readonly grantGate: { readonly kind: string; readonly id: string };
  readonly onRemove: (grantee: Grantee) => Promise<void>;
  readonly isRemoving: boolean;
  /**
   * Show the roles the grantee holds. A list where every row holds the
   * same one role (a team's members) leaves it off.
   */
  readonly showRoles?: boolean;
  /**
   * Draw the name as the kit's list row draws one (14/20, medium) with its
   * second line at 12/16: a team's people, where the rows are the page's
   * list. Off, the compact share dialog's 12/16 name.
   */
  readonly listName?: boolean;
}

/** A stable React key for an access-list entry: kind, id and relation. */
export function accessEntryKey(entry: PrincipalAccess): string {
  const p = entry.principal;
  return p ? `${p.kind}:${p.id}#${p.relation}` : "unknown";
}

export function AccessRow({
  entry,
  grantGate,
  onRemove,
  isRemoving,
  showRoles = true,
  listName = false,
}: AccessRowProps) {
  const principal = entry.principal;
  const grantee = principal ? granteeFromView(principal) : undefined;
  const isTeam = grantee?.kind === "team";
  const label = personLabel(principal);
  const displayName = label.name || "Unknown";
  const roleNames = [
    ...new Set(entry.roles.map((grant) => grant.role?.name || grant.role?.code).filter(Boolean)),
  ].join(", ");
  const subline = isTeam ? "Team" : (label.description ?? "");

  const handleRemove = useCallback(async () => {
    if (!grantee) return;
    try {
      await onRemove(grantee);
    } catch {
      // The share flow holds the error; the list shows it.
    }
  }, [grantee, onRemove]);

  return (
    <li className="stg:flex stg:items-center stg:justify-between stg:gap-2 stg:rounded-md stg:px-2 stg:py-1.5 stg:hover:bg-accent-hover stg:group">
      <div className="stg:flex stg:items-center stg:gap-2 stg:min-w-0">
        <GranteeAvatar
          kind={isTeam ? "team" : "identity_account"}
          name={principal?.name || principal?.email || "?"}
        />
        <div className="stg:min-w-0">
          <p className={cn("stg:text-foreground stg:truncate", listName ? "stg:text-sm stg:font-medium" : "stg:text-xs")}>{displayName}</p>
          {subline && (
            <p className={cn("stg:text-muted-foreground stg:truncate", listName ? "stg:text-xs" : "stg:text-2xs")}>{subline}</p>
          )}
        </div>
      </div>

      <div className="stg:flex stg:items-center stg:gap-1.5 stg:shrink-0">
        {showRoles && (
          <span className="stg:text-2xs stg:text-muted-foreground stg:capitalize">
            {roleNames || "—"}
          </span>
        )}
        {grantee && (
          <PermissionGate resource={grantGate} relation="can_grant_access" fail="closed">
            <IconButton
              size="xs"
              label={`Remove ${displayName}'s access`}
              icon={<RemoveIcon />}
              onClick={handleRemove}
              disabled={isRemoving}
              className="stg:opacity-0 stg:group-hover:opacity-100 stg:focus-visible:opacity-100 stg:hover:text-destructive stg:hover:bg-destructive-subtle"
            />
          </PermissionGate>
        )}
      </div>
    </li>
  );
}

function RemoveIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}
