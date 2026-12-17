/**
 * The Marketplace page against a fetch fake and a router transport. Pins:
 * the sources come first as chips, "All sources" then the four built-ins
 * then an added one, each chip carrying its count once read and a warning
 * when it cannot be read, and the page stands when some cannot (the
 * official one on a development server, the vendors unreachable here);
 * choosing a chip narrows the grid to that source and, for a failed one,
 * shows its sentence with a retry; one grid across the sources, the
 * Upload tile first, cards wearing the plugin's display name, author and
 * logo where the manifest carries them and a monogram where it does not,
 * each naming its source; the search box filters the grid and hides the
 * Upload tile; a card for a plugin the organization already holds says
 * "Installed"; Install on a card opens the install dialog for that entry
 * from that source; the Upload tile opens the uploader in a dialog; the
 * grid pages at CATALOG_PAGE_SIZE and a new query returns to page one;
 * Manage sources opens the dialog listing the built-ins as such with
 * Remove on the added one only, and each row says what its catalogue
 * offers and what it lists that cannot be installed, a fact the grid
 * itself never shows. Add source asks which plugin list to read when a
 * repository's lists differ, chooses nothing for the person, and a source
 * added before that says what it is not showing. And who may install (CON-01): an admin, whom the
 * server's self-check answers yes for `can_create_plugin`, gets Install
 * and the Upload tile; a member gets the same cards saying "Ask an admin
 * to install", no Install and no Upload tile; while the check is in flight
 * the grid is a skeleton, so neither flashes.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { GetServerInfoOutputSchema, PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginListSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";

import { StigmerContext } from "@stigmer/react-core";
import { CATALOG_PAGE_SIZE, MarketplaceCatalog, filterEntries } from "../MarketplaceCatalog.js";
import { resetGitHubListingCache } from "../sources/github.js";
import { MARKETPLACES_STORAGE_KEY } from "../useMarketplaces.js";
import {
  CLAUDE_FILE,
  CURSOR_FILE,
  HOSTED_COMMIT,
  HOSTED_MARKETPLACE_NAME,
  HOSTED_REPO,
  hostedFetch,
  hostedMarketplaceFiles,
  twoListMarketplaceFiles,
} from "./fixtures/hosted-marketplace.js";

const ORG = "acme";

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(MARKETPLACES_STORAGE_KEY, JSON.stringify({ [HOSTED_MARKETPLACE_NAME]: { type: "github", repo: HOSTED_REPO } }));
});

afterEach(() => {
  cleanup();
  resetGitHubListingCache();
});

/** Who is browsing: the self-check answers `can_create_plugin` yes for an admin, no for a member, and never for "asking". */
type Viewer = "admin" | "member" | "asking";

function transport(installedSlugs: readonly string[], viewer: Viewer) {
  return createRouterTransport(({ service }) => {
    service(GrantQueryController, {
      checkMyPermission: (input) =>
        viewer === "asking"
          ? new Promise<never>(() => {})
          : { isAuthorized: viewer === "admin" && input.relation === "can_create_plugin" && input.resource?.kind === "organization" },
    });
    service(PlatformQueryController, {
      // A development server: the official catalogue is not published for it.
      getServerInfo: () => create(GetServerInfoOutputSchema, { edition: 1, version: "dev" }),
    });
    service(PluginQueryController, {
      // The installed plugins, every page of them (one here).
      list: () =>
        create(PluginListSchema, {
          entries: installedSlugs.map((slug) => create(PluginSchema, { metadata: { id: `plg_${slug}`, slug, name: slug, org: ORG } })),
          nextPageToken: "",
        }),
      getByReference: () => {
        throw new ConnectError("no plugin", Code.NotFound);
      },
    });
  });
}

function renderCatalog(installedSlugs: readonly string[] = [], files = hostedMarketplaceFiles(), viewer: Viewer = "admin") {
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport(installedSlugs, viewer) });
  const { fetchImpl } = hostedFetch(files);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
  );
  return render(<MarketplaceCatalog org={ORG} fetchImpl={fetchImpl} />, { wrapper });
}

/** The chips, by accessible name, in order. */
function chips() {
  return within(screen.getByRole("radiogroup", { name: "Sources" })).getAllByRole("radio");
}

function chip(name: string) {
  return within(screen.getByRole("radiogroup", { name: "Sources" })).getByRole("radio", { name });
}

/** The notice that says which sources could not be read, found by its headline. */
async function unreadNotice(headline: string): Promise<HTMLElement> {
  const words = await screen.findByText(headline);
  return words.closest("[role]") as HTMLElement;
}

describe("MarketplaceCatalog: the sources first", () => {
  it("lists All sources, the official catalogue and the added one as chips; the page stands when one cannot be read", async () => {
    renderCatalog();
    expect(chips().map((radio) => radio.getAttribute("aria-label"))).toEqual(["All sources", "stigmer", HOSTED_MARKETPLACE_NAME]);
    expect(chip("All sources").getAttribute("aria-checked")).toBe("true");

    // The added source's cards paint without waiting for the others; the chip shows its count.
    await screen.findByRole("button", { name: "Install thermos" });
    expect(screen.getByRole("button", { name: "Install github" })).toBeTruthy();
    await waitFor(() => expect(chip(HOSTED_MARKETPLACE_NAME).textContent).toContain("2"));

    // A source that cannot be read is one notice, with a retry; the official one names the development build.
    const notice = await unreadNotice("Couldn't read stigmer.");
    expect(notice.textContent).toContain("development build");
    expect(notice.textContent).toContain("The plugins below come from your other sources.");
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("choosing a chip narrows the grid to that source; a failed source shows its sentence whole with a retry", async () => {
    renderCatalog();
    await screen.findByRole("button", { name: "Install thermos" });
    await unreadNotice("Couldn't read stigmer.");

    fireEvent.click(chip("stigmer"));
    expect(chip("stigmer").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("button", { name: "Install thermos" })).toBeNull();
    expect(screen.getByText(/development build/)).toBeTruthy();
    expect(screen.getByText("Couldn't load stigmer.")).toBeTruthy();
    // The Upload tile stays: uploading is not a source's business.
    expect(screen.getByRole("button", { name: /Upload a plugin/ })).toBeTruthy();

    fireEvent.click(chip(HOSTED_MARKETPLACE_NAME));
    expect(screen.getByRole("button", { name: "Install thermos" })).toBeTruthy();
    expect(screen.queryByText("Couldn't read stigmer.")).toBeNull();
  });
});

describe("MarketplaceCatalog: the grid", () => {
  it("shows the Upload tile first, then cards with a face, a display name, an author and a source mark", async () => {
    renderCatalog();
    const grid = await screen.findByRole("list", { name: "Plugins" });
    const items = within(grid).getAllByRole("listitem");
    expect(within(items[0]!).getByRole("button", { name: /Upload a plugin/ })).toBeTruthy();

    // thermos: the manifest's display name, author and logo, once its manifest is read.
    const thermos = items[1]!;
    await waitFor(() => expect(within(thermos).getByRole("heading", { level: 3 }).textContent).toBe("Thermos"));
    expect(within(thermos).getByText("by Acme")).toBeTruthy();
    expect(within(thermos).getByText("Keeps things warm.")).toBeTruthy();
    const logo = thermos.querySelector<HTMLImageElement>("img[src*='thermos/assets/logo.png']");
    expect(logo?.getAttribute("src")).toBe(`https://raw.githubusercontent.com/${HOSTED_REPO}/${HOSTED_COMMIT}/thermos/assets/logo.png`);
    expect(logo?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(thermos.textContent).toContain(HOSTED_MARKETPLACE_NAME);

    // github: no display name, no logo, so the name stands and a monogram wears the first letter.
    const github = items[2]!;
    expect(within(github).getByRole("heading", { level: 3 }).textContent).toBe("github");
    await waitFor(() => expect(github.querySelector("[data-monogram]")?.getAttribute("data-monogram")).toBe("G"));
  });

  it("filters the grid by the search box, hides the Upload tile while searching, and says when nothing matches", async () => {
    renderCatalog();
    await screen.findByRole("button", { name: "Install thermos" });
    fireEvent.change(screen.getByLabelText("Search plugins"), { target: { value: "GIT" } });
    expect(screen.queryByRole("button", { name: "Install thermos" })).toBeNull();
    expect(screen.getByRole("button", { name: "Install github" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Upload a plugin/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Search plugins"), { target: { value: "nothing-here" } });
    // The unreadable source's notice is a status too; the empty state is the one that names the search.
    expect(screen.getAllByRole("status").some((status) => status.textContent?.includes("Nothing matches \u201cnothing-here\u201d"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "Install thermos" })).toBeTruthy();
  });

  it("marks a plugin the organization holds as Installed and still offers to install it again", async () => {
    renderCatalog(["thermos"]);
    const button = await screen.findByRole("button", { name: "Install thermos" });
    await waitFor(() => expect(screen.getByText("Installed")).toBeTruthy());
    expect(button.textContent).toBe("Install again");
  });

  it("opens the install dialog for the chosen entry from its source", async () => {
    renderCatalog();
    fireEvent.click(await screen.findByRole("button", { name: "Install github" }));
    const dialog = await screen.findByRole("dialog", { name: "Install github" });
    expect(within(dialog).getByText(new RegExp(`From ${HOSTED_MARKETPLACE_NAME} `))).toBeTruthy();
  });

  it("the Upload tile opens the uploader in a dialog on the page", async () => {
    renderCatalog();
    fireEvent.click(await screen.findByRole("button", { name: /Upload a plugin/ }));
    const dialog = await screen.findByRole("dialog", { name: "Upload a plugin" });
    expect(within(dialog).getByTestId("plugin-folder-input")).toBeTruthy();
    expect(within(dialog).getByText(/Drop a plugin folder/)).toBeTruthy();
  });

  it("pages at CATALOG_PAGE_SIZE next and back, the Upload tile taking one slot on the first page, and a new query returns to page one", async () => {
    // A catalogue of thirty entries, each its own manifest-only directory.
    const files = hostedMarketplaceFiles();
    const many = Array.from({ length: 30 }, (_, index) => `plugin-${String(index).padStart(2, "0")}`);
    files.set(
      ".cursor-plugin/marketplace.json",
      `${JSON.stringify({ name: HOSTED_MARKETPLACE_NAME, plugins: many.map((name) => ({ name, source: name })) })}\n`,
    );
    for (const name of many) files.set(`${name}/.cursor-plugin/plugin.json`, `${JSON.stringify({ name })}\n`);
    renderCatalog([], files);

    await screen.findByRole("button", { name: "Install plugin-00" });
    let cards = within(screen.getByRole("list", { name: "Plugins" })).getAllByRole("listitem");
    expect(cards).toHaveLength(CATALOG_PAGE_SIZE); // the tile plus 23 cards
    expect(screen.getByRole("button", { name: `Install plugin-${CATALOG_PAGE_SIZE - 2}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Install plugin-${CATALOG_PAGE_SIZE - 1}` })).toBeNull();

    const pagination = screen.getByRole("navigation", { name: "Plugins pagination" });
    expect(pagination.textContent).toContain("Page 1 of 2");
    fireEvent.click(within(pagination).getByRole("button", { name: "Next" }));
    cards = within(screen.getByRole("list", { name: "Plugins" })).getAllByRole("listitem");
    expect(cards).toHaveLength(30 - (CATALOG_PAGE_SIZE - 1));
    expect(screen.queryByRole("button", { name: /Upload a plugin/ })).toBeNull();
    expect(screen.getByRole("button", { name: `Install plugin-${CATALOG_PAGE_SIZE - 1}` })).toBeTruthy();

    fireEvent.click(within(screen.getByRole("navigation", { name: "Plugins pagination" })).getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("navigation", { name: "Plugins pagination" }).textContent).toContain("Page 1 of 2");
    expect(screen.getByRole("button", { name: /Upload a plugin/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search plugins"), { target: { value: "plugin-2" } });
    expect(screen.queryByRole("navigation", { name: "Plugins pagination" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Install plugin-2/ })).toHaveLength(10);
  });
});

describe("MarketplaceCatalog: Manage sources", () => {
  it("opens a dialog listing the built-in as such, Remove on the added one only, and the add form behind its disclosure", async () => {
    renderCatalog();
    await screen.findByRole("button", { name: "Install thermos" });
    fireEvent.click(screen.getByRole("button", { name: "Manage sources" }));
    const dialog = await screen.findByRole("dialog", { name: "Sources" });
    const list = within(dialog).getByRole("list", { name: "Known sources" });
    // The rows themselves; a row's disclosure of dropped entries nests its own list.
    const items = Array.from(list.querySelectorAll(":scope > li"));
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain("stigmer");
    expect(items[0]?.textContent).toContain("built in");
    expect(within(list).getAllByRole("button", { name: /^Remove source/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      `Remove source ${HOSTED_MARKETPLACE_NAME}`,
    ]);
    // The user's own catalogue is one click away, never presented as a way to browse a vendor.
    expect(within(dialog).getByText("Add your own catalogue")).toBeTruthy();
    expect(within(dialog).getByText(/A repository you or your company publish/)).toBeTruthy();
    expect(within(dialog).getByRole("form", { name: "Add a source" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Add source" })).toBeTruthy();
    // A format path in a reader's sentence (`.cursor-plugin/marketplace.json`) is a fact; a vendor's catalogue on offer would be a presentation.
    expect(dialog.textContent).not.toMatch(/Cursor's|Claude Code's|Codex's|cursor-plugins|claude-code-plugins|codex-plugins/);
  });

  /** Opens Manage sources and returns the dialog. */
  async function manageSources(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole("button", { name: "Manage sources" }));
    return screen.findByRole("dialog", { name: "Sources" });
  }

  it("asks which list to read when a repository's lists offer different plugins, and adds the one chosen", async () => {
    window.localStorage.clear();
    renderCatalog([], twoListMarketplaceFiles());
    const dialog = await manageSources();
    const add = () => within(dialog).getByRole("button", { name: "Add source" }) as HTMLButtonElement;
    fireEvent.change(within(dialog).getByLabelText("GitHub repository"), { target: { value: HOSTED_REPO } });
    fireEvent.click(add());

    const question = await within(dialog).findByRole("group", {
      name: "This repository has 2 plugin lists, and they offer different plugins. Which one do you want?",
    });
    const lists = within(question).getAllByRole("radio") as HTMLInputElement[];
    expect(lists.map((radio) => radio.closest("label")?.textContent)).toEqual([
      `Claude Code's list, 1 plugin${CLAUDE_FILE}`,
      `Cursor's list, 2 plugins${CURSOR_FILE}`,
    ]);
    // The button follows the lists, so the answer is on the way to it.
    expect(question.compareDocumentPosition(add()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing is chosen for the person, and nothing is added until they choose.
    expect(lists.some((radio) => radio.checked)).toBe(false);
    expect(add().disabled).toBe(true);
    // The focus moves once the lists are drawn, a moment after they appear: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(lists[0]));

    fireEvent.click(lists[1]!);
    expect(add().disabled).toBe(false);
    fireEvent.click(add());
    expect(await within(dialog).findByText(`Added source '${HOSTED_MARKETPLACE_NAME}'.`)).toBeTruthy();
    expect(within(dialog).queryByRole("group", { name: /plugin lists/ })).toBeNull();
    const row = within(dialog).getByRole("list", { name: "Known sources" }).lastElementChild as HTMLElement;
    expect(row.textContent).toContain(`github.com/${HOSTED_REPO}, reading ${CURSOR_FILE}`);
    await waitFor(() => expect(row.textContent).toContain("Offers 2 plugins"));
    expect(row.textContent).not.toContain("Not shown");
  });

  it("forgets the lists when another repository is typed, and never offers one that cannot be read", async () => {
    window.localStorage.clear();
    renderCatalog([], twoListMarketplaceFiles().set(CLAUDE_FILE, "{ oops"));
    const dialog = await manageSources();
    const repository = within(dialog).getByLabelText("GitHub repository");
    fireEvent.change(repository, { target: { value: HOSTED_REPO } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add source" }));
    const [broken, readable] = (await within(dialog).findAllByRole("radio")) as HTMLInputElement[];
    expect(broken?.disabled).toBe(true);
    expect(broken?.closest("label")?.textContent).toContain("Claude Code's list, cannot be read");
    await waitFor(() => expect(document.activeElement).toBe(readable));

    fireEvent.change(repository, { target: { value: "acme/other" } });
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect((within(dialog).getByRole("button", { name: "Add source" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says what a source added before the question existed is not showing, and how to read it", async () => {
    renderCatalog([], twoListMarketplaceFiles());
    await screen.findByRole("button", { name: "Install thermos" });
    const dialog = await manageSources();
    expect(
      within(dialog).getByText(
        `Not shown: Cursor's list, 2 plugins (${CURSOR_FILE}). To read another list, remove this source and add it again.`,
      ),
    ).toBeTruthy();
  });

  it("says what each catalogue came to on its row, and the storefront itself says nothing about dropped entries", async () => {
    renderCatalog();
    await screen.findByRole("button", { name: "Install thermos" });
    // The fixture lists `ghost`, whose directory the tree lacks: dropped with its sentence, which the grid never shows.
    expect(screen.queryByText(/cannot be installed/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Manage sources" }));
    const dialog = await screen.findByRole("dialog", { name: "Sources" });
    const row = within(dialog).getAllByRole("listitem").find((item) => item.textContent?.includes(HOSTED_MARKETPLACE_NAME));
    expect(row).toBeTruthy();
    expect(within(row!).getByText("Offers 2 plugins; 1 entry it lists cannot be installed from here.")).toBeTruthy();
    expect(within(row!).getByText(/'ghost'.*not offered/)).toBeTruthy();
    // A source that could not be read says so in the same place.
    const official = within(dialog).getAllByRole("listitem").find((item) => item.textContent?.startsWith("stigmer"));
    expect(official?.textContent).toContain("cannot be read: the official marketplace is published with each release");
  });
});

describe("filterEntries", () => {
  const entries = [
    { name: "thermos", dir: "thermos", description: "Keeps things warm." },
    { name: "github", dir: "third_party/github" },
  ];
  it("matches name or description case-insensitively and returns everything for an empty query", () => {
    expect(filterEntries(entries, "")).toBe(entries);
    expect(filterEntries(entries, "  ").length).toBe(2);
    expect(filterEntries(entries, "WARM").map((e) => e.name)).toEqual(["thermos"]);
    expect(filterEntries(entries, "hub").map((e) => e.name)).toEqual(["github"]);
    expect(filterEntries(entries, "zzz")).toEqual([]);
  });
});

describe("MarketplaceCatalog: who may install", () => {
  it("CON-01 offers an admin Install on each card and the Upload tile", async () => {
    renderCatalog([], hostedMarketplaceFiles(), "admin");
    expect(await screen.findByRole("button", { name: "Install thermos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Upload a plugin/ })).toBeTruthy();
    expect(screen.queryByText("Ask an admin to install")).toBeNull();
  });

  it("CON-01 shows a member every card saying who installs, with no Install and no Upload tile", async () => {
    renderCatalog([], hostedMarketplaceFiles(), "member");
    const grid = await screen.findByRole("list", { name: "Plugins" });
    const cards = within(grid).getAllByRole("listitem");
    expect(cards.length).toBeGreaterThan(1);
    for (const card of cards) expect(within(card).getByText("Ask an admin to install")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Install / })).toBeNull();
    expect(screen.queryByRole("button", { name: /Upload a plugin/ })).toBeNull();
  });

  it("CON-01 shows a member a plugin the organization holds as Installed, with nothing to press", async () => {
    renderCatalog(["thermos"], hostedMarketplaceFiles(), "member");
    await waitFor(() => expect(screen.getByText("Installed")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Install thermos" })).toBeNull();
  });

  it("CON-01 offers neither Install nor the ask while the server has not answered: the grid waits as a skeleton", async () => {
    const { container } = renderCatalog([], hostedMarketplaceFiles(), "asking");
    // The sources are read (their chip counts land) while the grid still waits on who may install.
    await waitFor(() => expect(chip(HOSTED_MARKETPLACE_NAME).textContent).toMatch(/\d/));
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(screen.queryByRole("list", { name: "Plugins" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Install / })).toBeNull();
    expect(screen.queryByText("Ask an admin to install")).toBeNull();
    expect(screen.queryByRole("button", { name: /Upload a plugin/ })).toBeNull();
  });
});
