"use client";

import { useId } from "react";
import type { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import type { GranteeKind } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { UNSTYLED_FIELDSET } from "../internal/element-resets.js";
import { useRoleSelector } from "./useRoleSelector.js";
import { Radio } from "../internal/form/index.js";

/** Props for {@link RoleSelector}. */
export interface RoleSelectorProps {
  /** The resource kind whose grantable roles to display. */
  readonly kind: ApiResourceKind | null;
  /** Fired when the user selects a role. */
  readonly onSelect?: (role: IamRole) => void;
  /** Externally controlled selected role — makes this a controlled component. */
  readonly selected?: IamRole | null;
  /** Initial role to select (uncontrolled mode). */
  readonly defaultRole?: IamRole;
  /** Disable all role options. */
  readonly disabled?: boolean;
  /**
   * Who the role is for. A team is offered only the kind's team roles.
   * Defaults to a person.
   */
  readonly granteeKind?: GranteeKind;
  /**
   * Roles to leave out even though the kind grants them: the ones the
   * caller may not assign (an organization's `owner`, for anyone who is not
   * its owner). See {@link useRoleSelector}.
   */
  readonly omitRoles?: readonly IamRole[];
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * Styled radio-group for selecting an IAM role.
 *
 * Displays all grantable roles for the given resource kind as
 * selectable pills, each showing the role name and description.
 *
 * For a headless alternative, use {@link useRoleSelector} directly.
 *
 * All visual properties flow through `--stgm-*` design tokens.
 *
 * @example
 * ```tsx
 * import type { IamRole } from "@stigmer/client";
 *
 * function InviteRole() {
 *   const [role, setRole] = useState<IamRole | null>(null);
 *   return <RoleSelector kind={ApiResourceKind.organization} selected={role} onSelect={setRole} />;
 * }
 * ```
 */
export function RoleSelector({
  kind,
  onSelect,
  selected: controlledSelected,
  defaultRole,
  disabled = false,
  granteeKind = "identity_account",
  omitRoles,
  className,
}: RoleSelectorProps) {
  // Instance-scoped radio-group name (oss#593): a hardcoded name would make
  // every mounted RoleSelector share ONE radio group — with two copies on a
  // page (e.g. zone-cached detail pages), keyboard selection escapes into
  // the other, possibly aria-hidden, copy.
  const groupName = useId();

  const { options, selected: internalSelected, select } = useRoleSelector(
    kind,
    defaultRole,
    granteeKind,
    omitRoles,
  );

  const currentSelected = controlledSelected !== undefined
    ? controlledSelected
    : internalSelected;

  const handleSelect = (role: IamRole) => {
    select(role);
    onSelect?.(role);
  };

  if (options.length === 0) {
    return null;
  }

  return (
    <fieldset className={cn(UNSTYLED_FIELDSET, "stg:flex stg:flex-col stg:gap-1.5", className)}>
      <legend className="stg:mb-1.5 stg:text-xs stg:font-medium stg:text-foreground">Role</legend>
      <div className="stg:flex stg:flex-wrap stg:gap-2">
        {options.map((opt) => {
          const isChecked = currentSelected === opt.role;
          return (
            <label
              key={opt.value}
              className={cn(
                "stg:inline-flex stg:cursor-pointer stg:flex-col stg:rounded-md stg:border stg:px-3 stg:py-2 stg:text-xs stg:transition-colors",
                isChecked
                  ? "stg:border-primary stg:bg-primary-subtle stg:text-primary stg:font-medium"
                  : "stg:border-input stg:bg-background stg:text-muted-foreground stg:hover:border-border stg:hover:text-foreground",
                disabled && "stg:pointer-events-none stg:opacity-50",
              )}
            >
              <Radio
                visuallyHidden
                name={groupName}
                value={opt.value}
                checked={isChecked}
                disabled={disabled}
                onChange={() => handleSelect(opt.role)}
              />
              <span>{opt.label}</span>
              <span className="stg:text-2xs stg:text-muted-foreground stg:font-normal stg:mt-0.5">
                {opt.description}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
