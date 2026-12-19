/**
 * Pins the Evals tab on a plugin: the suite summary (cases, tags,
 * findings, the cases not run yet with their feature) or the sentence for
 * a plugin with no cases; the Run evals form only for the plugin's editors
 * (asked as `can_edit` on the plugin, and shown only once the check
 * answers yes: neither it nor Cancel shows while the check is pending or
 * after it failed, nor to a non-editor), whose start sends the plugin's
 * id, organization and the form's settings, no name, and opens the new
 * eval run (by default no models and 0 tries, so each case's own model and
 * runs apply, and a cleared tries field sends 0 again), each eval run
 * labelled by the plugin and when it started (in UTC, as the Quality tab
 * dates read), a run picked opening where it stands without scrolling the
 * page, its targets added once the
 * case's own model is switched off, switched to another engine (which
 * drops the model picked) and removed; a past eval run opened from the
 * list; an eval run's view with a row per case, WITH, W/OUT and Δ, and its
 * tries as links to their runs; Cancel for an editor while it runs; and
 * Compare, case by case, with a changed case marked, a request for two
 * different eval runs when both pickers name one, and each read's error
 * when one fails; a failed read again of the past eval runs keeps the last
 * list with a notice, and a failed first read shows the error; a finding
 * shows its message once, which starts with its path. Findings, that notice
 * and the changed mark are drawn in the at-risk colour the theme contract
 * measures on the surfaces they sit on.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { EvalRunAblation } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { EvalRunsTab } from "../EvalRunsTab";
import { utcMinuteOf } from "../../score/quality-view";
import { evalStartOf, evalWith } from "./eval-fixture";

/** How the tab labels the fixture's eval `id` of thermos. */
function labelOf(id: string): string {
  return `thermos · started ${utcMinuteOf(evalStartOf(id))}`;
}

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: ({
    onValueChange,
    onHarnessChange,
  }: {
    onValueChange: (modelId: string) => void;
    onHarnessChange: (harness: "claude") => void;
  }) => (
    <>
      <button type="button" onClick={() => onValueChange("claude-haiku-4-5")}>
        pick a model
      </button>
      <button type="button" onClick={() => onHarnessChange("claude")}>
        use claude
      </button>
    </>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const plugin = create(PluginSchema, {
  metadata: { id: "plg_1", org: "org_acme", name: "thermos", slug: "thermos" },
  status: {
    evals: {
      dir: "evals",
      caseCount: 2,
      caseTags: ["smoke"],
      cases: [
        { caseName: "review-fires", path: "evals/review-fires" },
        {
          caseName: "needs-fixture",
          path: "evals/needs-fixture",
          unsupported: "plugins",
        },
      ],
      findings: [
        {
          kind: "eval-case-invalid",
          message: "evals/bad/prompt.md: unknown key 'foo'",
          path: "evals/bad/prompt.md",
        },
      ],
    },
  },
});

function client(
  evals: EvalRun[],
  opts: {
    canEdit?: boolean;
    started?: EvalRun;
    /** The `can_edit` check never answers, or fails. */
    check?: "pending" | "fails";
  } = {},
) {
  const byId = new Map(
    evals.map((evalRun) => [evalRun.metadata?.id ?? "", evalRun]),
  );
  if (opts.started) byId.set(opts.started.metadata?.id ?? "", opts.started);
  return {
    evalrun: {
      listByPlugin: vi.fn(async () => ({ entries: evals, nextPageToken: "" })),
      get: vi.fn(async (id: string) => byId.get(id)),
      create: vi.fn(async () => opts.started),
      cancel: vi.fn(async (id: string) => byId.get(id)),
    },
    grant: {
      checkMyPermission: vi.fn(() =>
        opts.check === "pending"
          ? new Promise<never>(() => undefined)
          : opts.check === "fails"
            ? Promise.reject(new Error("authorization is unavailable"))
            : Promise.resolve({ isAuthorized: opts.canEdit ?? true }),
      ),
    },
  };
}

/**
 * Waits until the `can_edit` check has been asked and its answer, or its
 * failure, has reached the tab's state, so an assertion reads the settled
 * view rather than the one rendered while the check was still pending.
 */
async function permissionSettled(mock: ReturnType<typeof client>): Promise<void> {
  await vi.waitFor(() =>
    expect(mock.grant.checkMyPermission).toHaveBeenCalled(),
  );
  await act(async () => {
    await Promise.allSettled(
      mock.grant.checkMyPermission.mock.results.map(
        (result) => result.value as Promise<unknown>,
      ),
    );
  });
}

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>
          {children}
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("EvalRunsTab on a plugin", () => {
  it("summarises the suite: cases, tags, findings, and the cases not run yet", async () => {
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(client([])) });
    expect(screen.getByText(/2 cases in/)).toBeDefined();
    expect(screen.getByText(/tags: smoke/)).toBeDefined();
    const notRun = screen.getByRole("list", { name: "Cases not run yet" });
    expect(
      within(notRun).getByText(/not run yet: plugins/),
    ).toBeDefined();
    // The message starts with the path, as the library writes it: shown once.
    // A finding is drawn in the at-risk colour the theme contract measures
    // on a card.
    expect(
      screen.getByText("evals/bad/prompt.md: unknown key 'foo'").className,
    ).toContain("stg:text-status-degraded");
    expect(screen.getAllByText(/evals\/bad\/prompt\.md/)).toHaveLength(1);
    expect(await screen.findByText("No eval runs yet.")).toBeDefined();
  });

  it("says so for a plugin with no evals/ cases, and offers no form", async () => {
    const bare = create(PluginSchema, {
      metadata: { id: "plg_2", org: "org_acme", name: "bare" },
    });
    render(<EvalRunsTab plugin={bare} />, { wrapper: wrap(client([])) });
    expect(screen.getByText(/This plugin has no evals\/ cases/)).toBeDefined();
    await screen.findByText("No eval runs yet.");
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("hides Run evals from someone who cannot edit the plugin", async () => {
    const mock = client([], { canEdit: false });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    await screen.findByText("No eval runs yet.");
    await vi.waitFor(() =>
      expect(mock.grant.checkMyPermission).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: expect.objectContaining({ kind: "plugin", id: "plg_1" }),
          relation: "can_edit",
        }),
      ),
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull(),
    );
  });

  it("starts an eval for the plugin with the form's settings and opens it", async () => {
    const started = evalWith(
      [{ name: "review-fires", score: 1, delta: 0.67 }],
      undefined,
      "evr_new",
    );
    const mock = client([], { started });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    fireEvent.click(
      await screen.findByRole("switch", { name: "Use each case's own model" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    fireEvent.change(screen.getByLabelText("Tries per case"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Cost limit (USD)"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("switch", { name: /without the plugin/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        org: "org_acme",
        pluginId: "plg_1",
        name: "",
        targets: [{ harness: Harness.STIGMER, modelName: "claude-haiku-4-5" }],
        runs: 5,
        ablation: EvalRunAblation.none,
        maxCostUsd: 2,
        concurrency: 1,
      }),
    );
    expect(await screen.findByText(labelOf("evr_new"))).toBeDefined();
  });

  it("sends no models and no tries by default, so each case's own model and runs apply", async () => {
    const started = evalWith([], undefined, "evr_new");
    const mock = client([], { started });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    const own = await screen.findByRole("switch", {
      name: "Use each case's own model",
    });
    expect(own.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("button", { name: "pick a model" })).toBeNull();
    expect(
      (screen.getByLabelText("Tries per case") as HTMLInputElement).value,
    ).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ targets: [], runs: 0 }),
    );
  });

  it("sends 0 tries again once the tries field is cleared", async () => {
    const started = evalWith([], undefined, "evr_new");
    const mock = client([], { started });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    const runs = await screen.findByLabelText("Tries per case");
    fireEvent.change(runs, { target: { value: "4" } });
    fireEvent.change(runs, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ runs: 0 }),
    );
  });

  it("builds the targets from the form: adds a model, switches an engine (dropping its model), removes one, and sets tries at once", async () => {
    const started = evalWith([], undefined, "evr_new");
    const mock = client([], { started });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    fireEvent.click(
      await screen.findByRole("switch", { name: "Use each case's own model" }),
    );
    expect(screen.queryByRole("button", { name: /^Remove model/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a model" }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "pick a model" })[1]!,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "use claude" })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Remove model 1" }));
    expect(
      screen.getAllByRole("button", { name: "pick a model" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Remove model/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Tries at once"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [{ harness: Harness.CLAUDE }],
        concurrency: 4,
      }),
    );
  });

  it("refuses to start with a cost limit the API refuses", async () => {
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(client([])) });
    fireEvent.change(await screen.findByLabelText("Cost limit (USD)"), {
      target: { value: "0" },
    });
    expect(screen.getByText(/more than \$0/)).toBeDefined();
    expect(
      (screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows the newest eval run case by case, with Δ, and its tries as links to their runs", async () => {
    const latest = evalWith([{ name: "review-fires", score: 1, delta: 0.67 }]);
    const onNavigateToRun = vi.fn();
    render(
      <EvalRunsTab plugin={plugin} onNavigateToRun={onNavigateToRun} />,
      { wrapper: wrap(client([latest])) },
    );
    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", {
        name: /Difference/,
      }),
    ).toBeDefined();
    const row = within(table).getByRole("row", { name: /review-fires/ });
    expect(within(row).getByText("1.00")).toBeDefined();
    expect(within(row).getByText("0.33")).toBeDefined();
    expect(within(row).getByText("+0.67")).toBeDefined();
    fireEvent.click(within(row).getByRole("button", { name: "review-fires" }));
    fireEvent.click(screen.getByRole("button", { name: "Open try 1 with the plugin" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_review-fires_1");
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toContain("With, try 2 · not graded: platform busy");
  });

  it("opens a past eval picked from the list", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    onTestFinished(() => {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
    // Started two minutes apart: the label reads to the minute.
    const newer = evalWith([{ name: "a", score: 1 }], undefined, "evr_180");
    const older = evalWith([{ name: "a", score: 0.5 }], undefined, "evr_60");
    render(<EvalRunsTab plugin={plugin} />, {
      wrapper: wrap(client([newer, older])),
    });
    expect(await screen.findByText(labelOf("evr_180"))).toBeDefined();
    const list = screen.getByRole("list", { name: "Past eval runs" });
    const [first, second] = within(list).getAllByRole("button");
    expect(first?.getAttribute("aria-current")).toBe("true");
    fireEvent.click(second!);
    expect(await screen.findByText(labelOf("evr_60"))).toBeDefined();
    expect(screen.queryByText(labelOf("evr_180"))).toBeNull();
    // The plugin tab keeps its order, so picking a run moves nothing.
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(second?.getAttribute("aria-current")).toBe("true");
    expect(first?.getAttribute("aria-current")).toBeNull();
  });

  it("offers an editor Cancel while the eval runs", async () => {
    const running = evalWith([{ name: "review-fires" }]);
    running.status!.phase = EvalRunPhase.running;
    const mock = client([running]);
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await vi.waitFor(() =>
      expect(mock.evalrun.cancel).toHaveBeenCalledWith("evr_1"),
    );
  });

  it("keeps the last list when a read again fails, with a small stale notice", async () => {
    const running = evalWith([{ name: "review-fires" }]);
    running.status!.phase = EvalRunPhase.running;
    const mock = client([running]);
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    expect(await screen.findByText(labelOf("evr_1"))).toBeDefined();
    mock.evalrun.listByPlugin.mockRejectedValueOnce(
      new Error("the server is unavailable"),
    );
    // A cancel reads the list again.
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(
      (
        await screen.findByText(
          "Could not refresh the eval runs (the server is unavailable); this is the last list read.",
        )
      ).className,
    ).toContain("stg:text-status-degraded");
    const list = screen.getByRole("list", { name: "Past eval runs" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
  });

  it("shows the error alone when the first read of the list fails", async () => {
    const mock = client([]);
    mock.evalrun.listByPlugin.mockRejectedValueOnce(
      new Error("the server is unavailable"),
    );
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    expect(await screen.findByText(/the server is unavailable/)).toBeDefined();
    expect(screen.queryByRole("list", { name: "Past eval runs" })).toBeNull();
    expect(screen.queryByText("No eval runs yet.")).toBeNull();
  });

  it("offers no Cancel to someone who cannot edit the plugin", async () => {
    const running = evalWith([{ name: "review-fires" }]);
    running.status!.phase = EvalRunPhase.running;
    const mock = client([running], { canEdit: false });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    expect(await screen.findByRole("table")).toBeDefined();
    await permissionSettled(mock);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it.each(["pending", "fails"] as const)(
    "shows neither Run evals nor Cancel while the can_edit check %s",
    async (check) => {
      const running = evalWith([{ name: "review-fires" }]);
      running.status!.phase = EvalRunPhase.running;
      const mock = client([running], { check });
      render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
      expect(await screen.findByRole("table")).toBeDefined();
      if (check === "fails") {
        await permissionSettled(mock);
      } else {
        await vi.waitFor(() =>
          expect(mock.grant.checkMyPermission).toHaveBeenCalled(),
        );
      }
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    },
  );

  it("compares two evals case by case and marks a changed case", async () => {
    const newer = evalWith(
      [
        { name: "steady", score: 1, delta: 0.5 },
        { name: "better", score: 1, delta: 0.6 },
      ],
      undefined,
      "evr_2",
    );
    const older = evalWith(
      [
        { name: "steady", score: 1, delta: 0.5 },
        { name: "better", score: 0.5, delta: 0.1 },
      ],
      undefined,
      "evr_1",
    );
    render(<EvalRunsTab plugin={plugin} />, {
      wrapper: wrap(client([newer, older])),
    });
    expect(await screen.findByLabelText("Before")).toBeDefined();
    const compare = await vi.waitFor(() => {
      const found = screen
        .queryAllByRole("table")
        .find((table) => within(table).queryByText("Δ before") !== null);
      if (found === undefined) throw new Error("no comparison yet");
      return found;
    });
    const changed = within(compare).getByRole("row", { name: /better/ });
    expect(changed.getAttribute("data-changed")).toBe("true");
    // The changed mark sits on the row's muted fill, a surface the theme
    // contract measures at-risk text on.
    expect(within(changed).getByText("changed").className).toContain(
      "stg:text-status-degraded",
    );
    expect(
      within(compare)
        .getByRole("row", { name: /steady/ })
        .getAttribute("data-changed"),
    ).toBeNull();
  });

  it("shows a comparison read's error, never loading forever", async () => {
    const newer = evalWith([{ name: "a", score: 1 }], undefined, "evr_2");
    const older = evalWith([{ name: "a", score: 0.5 }], undefined, "evr_1");
    const mock = client([newer, older]);
    mock.evalrun.get.mockImplementation(async (id: string) => {
      if (id === "evr_1") throw new Error("the server is unavailable");
      return newer;
    });
    render(<EvalRunsTab plugin={plugin} />, { wrapper: wrap(mock) });
    const alert = await screen.findByText("Couldn't load the Before eval run.");
    expect(alert).toBeDefined();
    expect(screen.queryByText("Loading the comparison…")).toBeNull();
  });

  it("asks for two different evals when both pickers name the same one", async () => {
    const newer = evalWith([{ name: "a", score: 1 }], undefined, "evr_2");
    const older = evalWith([{ name: "a", score: 0.5 }], undefined, "evr_1");
    render(<EvalRunsTab plugin={plugin} />, {
      wrapper: wrap(client([newer, older])),
    });
    expect(screen.queryByText("Pick two different eval runs.")).toBeNull();
    fireEvent.change(await screen.findByLabelText("After"), {
      target: { value: "evr_1" },
    });
    expect(screen.getByText("Pick two different eval runs.")).toBeDefined();
    expect(
      screen
        .queryAllByRole("table")
        .some((table) => within(table).queryByText("Δ before") !== null),
    ).toBe(false);
  });
});
