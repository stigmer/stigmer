"use client";

import { useId } from "react";
import { getErrorReason } from "@stigmer/client";
import type { Plan } from "@stigmer/apis/ai/stigmer/billing/plan/v1/api_pb";
import { Button } from "../button/index.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import {
  formatAgentHoursTerms,
  formatChildOrgs,
  formatDay,
  formatMonthlyFee,
  type OfferedFeature,
} from "./plan-features.js";
import type { PlanMove } from "./plan-state.js";
import { NO_KNOWN_BILLING_CONSOLE } from "./redirect.js";

/** The reason a plan change is refused for want of a saved card (billing/subscription/v1/command.proto). */
export const PAYMENT_METHOD_REQUIRED = "PAYMENT_METHOD_REQUIRED";

/** Props for {@link ChangePlanDialog}. */
export interface ChangePlanDialogProps {
  /** The move to confirm; the dialog is open while it is set. */
  readonly move: PlanMove | null;
  /** The display name of a plan by id, for the plan being left. */
  readonly planName: (planId: string) => string;
  /**
   * For a switch, what the plan being left offers that the new one does
   * not (`featuresLost`). Empty, as for an upgrade, the dialog says
   * nothing is lost.
   */
  readonly losing?: readonly OfferedFeature[];
  /**
   * Whether the organization has a saved card. Every move but a cancel
   * needs one, because every period is collected from it.
   */
  readonly hasPaymentMethod: boolean;
  /**
   * The card was just saved on Stripe's page and is on its way to the
   * account: say so instead of asking for one again.
   */
  readonly awaitingPaymentMethod?: boolean;
  /** `true` while the move, or the card page, is in flight. */
  readonly isSubmitting: boolean;
  /** Why the last attempt failed, or `null`. */
  readonly error: Error | null;
  /** Make the move. */
  readonly onConfirm: () => void;
  /**
   * Leave to save a card, returning to this choice. `null` when the host
   * knows no page Stripe can return to: the dialog then says where to add
   * one instead.
   */
  readonly onAddPaymentMethod: (() => void) | null;
  /** Close without moving. */
  readonly onClose: () => void;
}

/**
 * The confirm step for a plan change. It states exactly what the move does
 * and when money moves: a subscription starts now and every period is
 * collected when it closes; a switch closes this period early, billed for
 * the time it ran; a cancel keeps the plan to its period's end and deletes
 * nothing. Without a saved card it offers the card page first.
 */
export function ChangePlanDialog({
  move,
  planName,
  losing = [],
  hasPaymentMethod,
  awaitingPaymentMethod,
  isSubmitting,
  error,
  onConfirm,
  onAddPaymentMethod,
  onClose,
}: ChangePlanDialogProps) {
  const headingId = useId();
  const needsCard =
    move !== null &&
    move.kind !== "cancel" &&
    (!hasPaymentMethod || getErrorReason(error)?.reason === PAYMENT_METHOD_REQUIRED);

  return (
    <DialogShell
      open={move !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      width="md"
      aria-labelledby={headingId}
    >
      {move && (
        <>
          <DialogHeader id={headingId} title={title(move)} onClose={onClose} closeDisabled={isSubmitting} />
          <DialogBody>
          {body(move, planName, losing)}

          {needsCard && (
            <p className="stg:rounded-md stg:bg-muted-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-foreground" role="status">
              {awaitingPaymentMethod
                ? "Your card is being saved. This takes a few seconds; the choice is kept."
                : `A saved card is needed first: every period is collected from it. ${onAddPaymentMethod === null ? NO_KNOWN_BILLING_CONSOLE : "You come back here after saving it."}`}
            </p>
          )}
          {error && getErrorReason(error)?.reason !== PAYMENT_METHOD_REQUIRED && (
            <ErrorMessage error={error} title="Couldn't change the plan." />
          )}
          </DialogBody>

          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>
              Not now
            </Button>
            {needsCard ? (
              onAddPaymentMethod !== null && (
                <Button onClick={onAddPaymentMethod} disabled={isSubmitting || awaitingPaymentMethod}>
                  Add a payment method
                </Button>
              )
            ) : (
              <Button
                variant={move.kind === "cancel" ? "destructive" : "primary"}
                onClick={onConfirm}
                disabled={isSubmitting}
              >
                {confirmLabel(move)}
              </Button>
            )}
          </DialogFooter>
        </>
      )}
    </DialogShell>
  );
}

function title(move: PlanMove): string {
  switch (move.kind) {
    case "subscribe":
      return `Subscribe to ${move.to.metadata?.name ?? "this plan"}`;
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

function body(move: PlanMove, planName: (planId: string) => string, losing: readonly OfferedFeature[]) {
  switch (move.kind) {
    case "subscribe":
      return (
        <div className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-muted-foreground">
          <p>
            {move.to.metadata?.name} starts now. Each monthly period is billed when it ends:{" "}
            {periodCharge(move.to)}
          </p>
          <p>Nothing is charged today.</p>
        </div>
      );
    case "switch":
      return (
        <div className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-muted-foreground">
          <p>
            The switch takes effect now. This period closes early and is billed for the time it ran on{" "}
            {planName(move.fromPlanId)}; a new monthly period opens on {move.to.metadata?.name} at{" "}
            {formatMonthlyFee(move.to.spec?.terms)}.
          </p>
          {losing.length > 0 && (
            <p>
              {move.to.metadata?.name} does not include {listFeatures(losing)}. {keepsWorking()}
            </p>
          )}
        </div>
      );
    case "resume":
      return (
        <p className="stg:text-xs stg:text-muted-foreground">
          The cancellation is withdrawn, and {move.to.metadata?.name} runs on into its next period.
        </p>
      );
    case "cancel":
      return (
        <div className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-muted-foreground">
          <p>
            {planName(move.fromPlanId)} stays in force until {formatDay(move.endsAt)}, then this organization is on
            Free. The period is billed as usual when it closes.
          </p>
          <p>Nothing you built is deleted. Creating what Free does not include is refused until you subscribe again.</p>
        </div>
      );
    default: {
      const exhaustive: never = move;
      return String(exhaustive);
    }
  }
}

function confirmLabel(move: PlanMove): string {
  switch (move.kind) {
    case "subscribe":
      return "Subscribe";
    case "switch":
      return "Switch now";
    case "resume":
      return "Keep plan";
    case "cancel":
      return "Cancel plan";
    default: {
      const exhaustive: never = move;
      return String(exhaustive);
    }
  }
}

/** What still works after a switch that gives features up: everything built. */
function keepsWorking(): string {
  return "Everything you built keeps working; only creating more is refused.";
}

/** "Teams", "Teams and Child organizations", "A, B and C". */
function listFeatures(features: readonly OfferedFeature[]): string {
  const labels = features.map((feature) => feature.label);
  return labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/**
 * What a period of the plan is billed at its end, in the customer's words:
 * the monthly fee, the fee for each child organization beyond those the
 * plan includes, and the price of each agent hour past the plan's
 * allowance, which the invoice also carries. Hours on a plan with no
 * hourly price pause instead, so they are never a charge and are left out,
 * as is how many agents the plan runs at once. Model usage runs on the
 * organization's own provider keys and is never on the invoice.
 */
function periodCharge(plan: Plan): string {
  const terms = plan.spec?.terms;
  const charges = [
    formatMonthlyFee(terms),
    formatChildOrgs(plan.spec?.entitlements, terms),
    terms?.perAgentHourMicros === undefined ? "" : formatAgentHoursTerms(plan.spec?.entitlements, terms),
  ];
  return `${charges.filter((charge) => charge !== "").join("; ")}.`;
}
