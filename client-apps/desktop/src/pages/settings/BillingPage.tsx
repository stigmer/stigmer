import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { BillingSection, type BillingRedirect } from "@stigmer/react-sdk";
import { useWebConsoleUrl } from "../../journey/web-console";

/**
 * Billing settings. The Tauri webview cannot host Stripe's pages (its
 * origin is not a web address Stripe can return to), so card setup and
 * the billing portal open in the system browser. Stripe returns
 * to the web console's public desktop bridge (`/desktop/billing`), which
 * needs no web sign-in and reopens the app through
 * `stigmer://billing/return`; `useDesktopBillingReturn` routes here with
 * the outcome, so a saved card reopens the plan being chosen. This page's
 * reads also refresh when the window regains focus. Connected to a server
 * whose web console the app does not know, there is no page to return to:
 * the kit's `null` leaves the plan and card readable and says where to
 * change them.
 */
export default function BillingPage() {
  const consoleUrl = useWebConsoleUrl();
  const redirect = useMemo<BillingRedirect | null>(
    () =>
      consoleUrl === null
        ? null
        : {
            openUrl: (url) => invoke("open_auth_in_browser", { authUrl: url }),
            returnUrl: `${consoleUrl}/desktop/billing`,
          },
    [consoleUrl],
  );
  const [searchParams, setSearchParams] = useSearchParams();

  const resumePlanId = useMemo(
    () =>
      searchParams.get("setup") === "success"
        ? (searchParams.get("plan") ?? undefined)
        : undefined,
    [searchParams],
  );

  const clearQuery = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  return (
    <BillingSection
      resumePlanId={resumePlanId}
      onResumeHandled={clearQuery}
      redirect={redirect}
    />
  );
}
