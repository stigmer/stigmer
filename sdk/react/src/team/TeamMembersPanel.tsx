"use client";

/**
 * A team's members: the access list on the team itself. A membership is a
 * grant row `identity_account:<p> member team:<t>`, so listing,
 * adding and removing members is the share flow on `{ kind: "team", id }`
 * with the one role a team grants, `member`. There is no role choice to
 * make, so this panel composes the picker and the shared access row
 * directly instead of the resource grant form.
 *
 * Only the organization's people are offered: a team cannot be a member
 * of a team, and neither the accounts an integrator's product created for
 * its own users nor the organization's service accounts are its people, so
 * both are left out (`includeAppUsers={false}`,
 * `includeServiceAccounts={false}`). People who sign in through their
 * organization's own identity provider stay. Anyone on the organization's
 * member list is an organization viewer, which the model requires of every
 * member, so the server has nothing to refuse about the people offered
 * here.
 *
 * `useTeamMembers` and `TeamMembersView` are the panel in two halves for a
 * team's page, which reads the list once for the rows and for the count
 * its delete line says; neither is on the kit's barrel.
 */
import { FieldError } from "../internal/form/index.js";
import { useMemo, useState } from "react";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { cn } from "@stigmer/design-tokens";
import { getUserMessage, granteeFromView, type Grantee } from "@stigmer/client";
import { Feature } from "@stigmer/apis/ai/stigmer/platform/v1/entitlement_pb";
import { planUpgradeFeature, UpgradeNotice } from "../billing/UpgradeNotice.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { AccessRow, accessEntryKey } from "../grant/AccessRow.js";
import { PermissionGate } from "../grant/PermissionGate.js";
import { PrincipalPicker, type SelectedGrantee } from "../grant/PrincipalPicker.js";
import { useShareFlow, type UseShareFlowReturn } from "../grant/useShareFlow.js";
import { Button } from "../button/Button.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { Tag } from "../internal/surface/Tag.js";
import { Section } from "../resource-detail/Section.js";
import { Plus } from "lucide-react";

/** Props for {@link TeamMembersPanel}. */
export interface TeamMembersPanelProps {
  /** The team's id (`metadata.id`). */
  readonly teamId: string;
  /** The organization's id (`metadata.id`), whose members can be added. */
  readonly org: string;
  /**
   * Draw the "Members" heading with its count. `true` (the default) where
   * the panel stands alone; `false` inside a card whose header names it.
   */
  readonly showHeading?: boolean;
  /**
   * Draw the panel as a section card: "Members" with its count in the
   * card's header, an "Add a person" act there for who may add, the people
   * as rows, and the picker only once Add a person is pressed. A team's
   * page uses it; `showHeading` is then ignored.
   */
  readonly asSection?: boolean;
  readonly className?: string;
}

/**
 * Lists a team's members and, for callers who may manage them, adds and
 * removes people.
 *
 * All visual properties flow through `--stgm-*` design tokens.
 */
export function TeamMembersPanel(props: TeamMembersPanelProps) {
  const members = useTeamMembers(props.teamId);
  return <TeamMembersView {...props} members={members} />;
}

/**
 * The share flow on a team: its people and adding or removing them. A team's
 * page reads it once and hands it to {@link TeamMembersView} and to the
 * delete card, so the count the delete line says is the list's own.
 */
export function useTeamMembers(teamId: string): UseShareFlowReturn {
  const team = useMemo(
    () => ({ kind: "team", id: teamId, resourceKind: ApiResourceKind.team }),
    [teamId],
  );
  return useShareFlow(team);
}

/**
 * {@link TeamMembersPanel} drawn from a share flow its caller holds
 * ({@link useTeamMembers}).
 */
export function TeamMembersView({
  teamId,
  org,
  showHeading = true,
  asSection = false,
  className,
  members: flow,
}: TeamMembersPanelProps & { readonly members: UseShareFlowReturn }) {
  const {
    accessList,
    isLoading,
    fetchError,
    refetch,
    grant,
    isGranting,
    grantError,
    revoke,
    isRevoking,
    revokeError,
  } = flow;

  const [adding, setAdding] = useState<SelectedGrantee | null>(null);
  // As a section, the picker waits for "Add a person"; standing alone it is always there.
  const [pickerOpen, setPickerOpen] = useState(!asSection);

  const members = useMemo(
    () =>
      accessList.flatMap((entry): Grantee[] => {
        const grantee = entry.principal ? granteeFromView(entry.principal) : undefined;
        return grantee ? [grantee] : [];
      }),
    [accessList],
  );

  const grantGate = { kind: "team", id: teamId };

  const addMember = async () => {
    if (!adding) return;
    try {
      await grant(adding.grantee, IamRole.member);
      setAdding(null);
      if (asSection) setPickerOpen(false);
    } catch {
      // The share flow holds the error; it is shown below.
    }
  };

  const content = (
    <div className={cn("stg:flex stg:flex-col stg:gap-3", !asSection && className)}>
      {showHeading && !asSection && (
        <div className="stg:flex stg:items-center stg:gap-2">
          <h4 className="stg:text-xs stg:font-semibold stg:text-foreground">Members</h4>
          {!isLoading && accessList.length > 0 && (
            <Tag>{accessList.length}</Tag>
          )}
        </div>
      )}

      {isLoading && <p className="stg:text-xs stg:text-muted-foreground">Loading members...</p>}

      {!isLoading && !fetchError && accessList.length === 0 && (
        <EmptyState variant="first-use" size="inline" title="No one is in this team yet." className="stg:px-0" />
      )}

      <ErrorMessage error={fetchError} title="Couldn't load the members." retry={refetch} />

      {!isLoading && accessList.length > 0 && (
        // The rows inset their hover surface; the list steps out by the same
        // amount so avatars line up with the heading and the picker.
        <ul className={cn(UNSTYLED_LIST, "stg:-mx-2 stg:flex stg:flex-col stg:gap-1")} aria-label="Members">
          {accessList.map((entry) => (
            <AccessRow
              key={accessEntryKey(entry)}
              entry={entry}
              grantGate={grantGate}
              onRemove={revoke}
              isRemoving={isRevoking}
              showRoles={false}
              listName={asSection}
            />
          ))}
        </ul>
      )}

      {revokeError && (
        <FieldError>
          {getUserMessage(revokeError)}
        </FieldError>
      )}

      <PermissionGate fail="closed" resource={grantGate} relation="can_grant_access">
        {pickerOpen && (
        <div className={cn("stg:flex stg:items-end stg:gap-2", accessList.length > 0 && "stg:mt-4 stg:border-t stg:border-border stg:pt-4")}>
          <PrincipalPicker
            org={org}
            value={adding}
            onChange={setAdding}
            excludeGrantees={members}
            includeAppUsers={false}
            includeServiceAccounts={false}
            disabled={isGranting}
            label="Add a person"
            autoFocus={false}
            className="stg:flex-1"
          />
          <Button
            size="xs"
            onClick={addMember}
            disabled={adding === null || isGranting}
            icon={isGranting ? <SpinnerIcon size={12} /> : undefined}
          >
            Add member
          </Button>
          {asSection && (
            <Button variant="ghost" size="xs" onClick={() => { setAdding(null); setPickerOpen(false); }} disabled={isGranting}>
              Cancel
            </Button>
          )}
        </div>
        )}
        {grantError && planUpgradeFeature(grantError) === Feature.teams ? (
          <UpgradeNotice feature={Feature.teams} error={grantError} className="stg:mt-1" />
        ) : grantError ? (
          <FieldError>
            {getUserMessage(grantError)}
          </FieldError>
        ) : null}
      </PermissionGate>
    </div>
  );

  if (!asSection) return content;
  return (
    <Section
      title="Members"
      count={isLoading || fetchError ? undefined : accessList.length}
      headerActions={
        !pickerOpen && (
          <PermissionGate fail="closed" resource={grantGate} relation="can_grant_access">
            <Button variant="outline" size="xs" icon={<Plus className="stg:size-3.5" aria-hidden="true" />} onClick={() => setPickerOpen(true)}>
              Add a person
            </Button>
          </PermissionGate>
        )
      }
    >
      {content}
    </Section>
  );
}
