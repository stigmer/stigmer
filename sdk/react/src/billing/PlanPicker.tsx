"use client";

import { cn } from "@stigmer/design-tokens";
import type { Plan } from "@stigmer/apis/ai/stigmer/billing/plan/v1/api_pb";
import { Button } from "../button/index.js";
import { LinkButton, type RenderLink } from "../button/LinkButton.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { cardClasses } from "../internal/surface/Card.js";
import { FEATURE_COPY } from "../internal/features.js";
import { ENTERPRISE_CLOUD_PLAN, FREE_PLAN, formatMonthlyFee, offeredFeatures, planTermLines } from "./plan-features.js";
import { planMove, type PlanMove, type PlanStanding } from "./plan-state.js";

/** Where Enterprise Cloud enquiries go by default. */
export const ENTERPRISE_CONTACT_URL = "https://stigmer.ai/contact-sales";

/** Props for {@link PlanPicker}. */
export interface PlanPickerProps {
  /** The plans that can be bought, cheapest first, as `buyablePlans` orders them. */
  readonly plans: readonly Plan[];
  /** Where the organization stands. */
  readonly standing: PlanStanding;
  /** The live period's end, which a cancel runs to. */
  readonly periodEnd?: Date;
  /**
   * Whether the viewer may change the plan (`can_manage_billing`). Without
   * it the comparison is read-only.
   */
  readonly canManage: boolean;
  /** Called with the move a choice makes; the host confirms it. */
  readonly onChoose: (move: PlanMove) => void;
  /** Disables every choice, e.g. while a change is in flight. */
  readonly disabled?: boolean;
  /** Where "Talk to us" for Enterprise Cloud links. Defaults to {@link ENTERPRISE_CONTACT_URL}. */
  readonly enterpriseHref?: string;
  /** Additional CSS class names. */
  readonly className?: string;
}

/**
 * The plan comparison: Free, each plan that can be bought, and
 * Enterprise Cloud, each with its price and what it offers today. A choice
 * reports the move it makes (subscribe, switch, resume or cancel) for the
 * host to confirm; the plan in force reads "Current plan".
 */
export function PlanPicker({
  plans,
  standing,
  periodEnd,
  canManage,
  onChoose,
  disabled,
  enterpriseHref = ENTERPRISE_CONTACT_URL,
  className,
}: PlanPickerProps) {
  const freeMove = planMove(standing, "free", periodEnd);
  return (
    <ul className={cn(UNSTYLED_LIST, "stg:grid stg:gap-3 stg:sm:grid-cols-2", className)} aria-label="Plans">
      <PlanOption
        name={FREE_PLAN.name}
        price={formatMonthlyFee(undefined)}
        features={[
          ...offeredFeatures(FREE_PLAN.entitlements).map((feature) => feature.label),
          ...FREE_PLAN.extras,
          ...planTermLines(FREE_PLAN.entitlements, undefined),
        ]}
        current={standing.kind === "free"}
        action={canManage && freeMove !== null ? { label: "Move to Free", move: freeMove } : undefined}
        disabled={disabled}
        onChoose={onChoose}
      />
      {plans.map((plan) => {
        const move = planMove(standing, plan, periodEnd);
        return (
          <PlanOption
            key={plan.metadata?.id ?? plan.metadata?.slug}
            name={plan.metadata?.name ?? ""}
            price={formatMonthlyFee(plan.spec?.terms)}
            features={[
              ...offeredFeatures(plan.spec?.entitlements).map((feature) => feature.label),
              ...planTermLines(plan.spec?.entitlements, plan.spec?.terms),
            ]}
            current={move === null && standing.kind !== "free"}
            action={canManage && move !== null ? { label: actionLabel(move), move } : undefined}
            disabled={disabled}
            onChoose={onChoose}
          />
        );
      })}
      <li className={cn(cardClasses(), "stg:flex stg:flex-col")}>
        <div className="stg:flex stg:items-baseline stg:justify-between stg:gap-2">
          <p className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">{ENTERPRISE_CLOUD_PLAN.name}</p>
          <p className="stg:text-xs stg:text-foreground">Quoted</p>
        </div>
        <ul className={cn(UNSTYLED_LIST, "stg:mt-2 stg:flex stg:flex-col stg:gap-0.5 stg:text-sm stg:text-muted-foreground")}>
          {[
            ENTERPRISE_CLOUD_PLAN.includes,
            ...ENTERPRISE_CLOUD_PLAN.features.map((feature) => FEATURE_COPY[feature].label),
            ENTERPRISE_CLOUD_PLAN.terms,
          ].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="stg:mt-auto stg:pt-3">
          {/* A button like the other plans' acts, still a link that opens the enquiry in a new tab. */}
          <LinkButton href={enterpriseHref} size="xs" variant="outline" renderLink={newTabLink}>
            Talk to us
          </LinkButton>
        </div>
      </li>
    </ul>
  );
}

/** The enquiry page opens in a new tab, so the plan comparison stays where it was. */
const newTabLink: RenderLink = ({ href, className, children }) => (
  <a href={href} target="_blank" rel="noreferrer" className={className}>
    {children}
  </a>
);

function PlanOption({
  name,
  price,
  features,
  current,
  action,
  disabled,
  onChoose,
}: {
  readonly name: string;
  readonly price: string;
  readonly features: readonly string[];
  readonly current: boolean;
  readonly action?: { readonly label: string; readonly move: PlanMove };
  readonly disabled?: boolean;
  readonly onChoose: (move: PlanMove) => void;
}) {
  return (
    <li
      className={cn(cardClasses({ selected: current }), "stg:flex stg:flex-col")}
      aria-current={current ? "true" : undefined}
    >
      <div className="stg:flex stg:items-baseline stg:justify-between stg:gap-2">
        <p className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">{name}</p>
        <p className="stg:text-xs stg:tabular-nums stg:text-foreground">{price}</p>
      </div>
      <ul className={cn(UNSTYLED_LIST, "stg:mt-2 stg:flex stg:flex-col stg:gap-0.5 stg:text-sm stg:text-muted-foreground")}>
        {features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
      <div className="stg:mt-auto stg:pt-3">
        {current ? (
          <span className="stg:text-xs stg:font-medium stg:text-primary">Current plan</span>
        ) : action ? (
          <Button
            variant={action.move.kind === "cancel" ? "outline" : "primary"}
            size="xs"
            disabled={disabled}
            onClick={() => onChoose(action.move)}
          >
            {action.label}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function actionLabel(move: PlanMove): string {
  switch (move.kind) {
    case "subscribe":
      return "Subscribe";
    case "switch":
      return `Switch to ${move.to.metadata?.name ?? "this plan"}`;
    case "resume":
      return `Keep ${move.to.metadata?.name ?? "this plan"}`;
    case "cancel":
      return "Move to Free";
    default: {
      const exhaustive: never = move;
      return String(exhaustive);
    }
  }
}
