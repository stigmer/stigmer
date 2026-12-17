// `stigmer marketplace add|list|show|remove` — the plugin marketplaces this
// CLI installs from. A noun group, like `config` and `auth`, because a
// marketplace is client-side configuration rather than a resource kind: the
// server never sees one, only the plugin archive a client pushes from it.
//
// `list` is offline (the config file alone). `add` and `show` fetch the tree
// once, so `add` also proves the source is a readable marketplace before it
// is recorded, and the recorded name is the one the marketplace file gives
// itself unless `--name` says otherwise. Nothing is cached; `show` reads the
// source every time and says so in its docs.
//
// A source can carry several marketplace files that offer different plugins
// (Cursor's repository lists hundreds for Cursor and two for Claude Code).
// `add` then asks which one to read, and off a terminal refuses toward
// `--file`, so a short list is never taken for the whole catalogue.
//
// Heavy modules load lazily inside the action so `--help` stays fast.

import type { Command } from "commander";
import { type OutputFlags, renderResult } from "../output/index.js";
import { addResultFlags, resultFormat } from "./shared.js";

interface AddFlags extends OutputFlags {
  name?: string;
  file?: string;
}

export function registerMarketplace(program: Command): void {
  const marketplace = program
    .command("marketplace")
    .description(
      "manage the sources the Marketplace installs from: the official catalogue and the ones you add",
    );

  const add = marketplace
    .command("add <source>")
    .description(
      "add a source: a directory, a GitHub 'owner/repo[@ref]', or that repository's URL",
    )
    .option(
      "--name <name>",
      "the name to install from (defaults to the name the marketplace file gives itself)",
    )
    .option(
      "--file <file>",
      "the marketplace file to read, when the source carries several that offer different plugins",
    )
    .action((source: string, options: AddFlags) => runAdd(source, options));
  addResultFlags(add);

  const list = marketplace
    .command("list")
    .description("list the known sources, the official catalogue and the added ones (offline)")
    .action((options: OutputFlags) => runList(options));
  addResultFlags(list);

  const show = marketplace
    .command("show <name>")
    .description("show the plugins a source offers (reads it)")
    .action((name: string, options: OutputFlags) => runShow(name, options));
  addResultFlags(show);

  const remove = marketplace
    .command("remove <name>")
    .description("remove an added source (installed plugins stay; the official catalogue cannot be removed)")
    .action((name: string, options: OutputFlags) => runRemove(name, options));
  addResultFlags(remove);
}

async function runAdd(source: string, flags: AddFlags): Promise<void> {
  const format = resultFormat(flags);
  const m = await import("../marketplace/index.js");
  const { CommandResult } = await import("../output/index.js");
  const { UsageError } = await import("../errors/index.js");
  const { isValidPluginName } = await import("@stigmer/plugin-package");

  const parsed = m.parseAddSource(source);
  if (flags.name !== undefined && !isValidPluginName(flags.name)) {
    throw new UsageError(
      `'${flags.name}' is not a marketplace name\n\nA name is lowercase letters, digits, '.' and '-', like 'cursor-plugins'.`,
    );
  }

  // Read before recording: an entry that cannot be read is a mistake caught
  // now, not on the first install, and the file's own name is the default.
  const { name, offered, added } = await m.withMarketplace(
    parsed,
    async (open) => {
      const file =
        flags.file ??
        (await m.chooseMarketplaceFile(
          parsed,
          m.marketplaceFilesToChoose(open.root),
          format,
        ));
      const added = { ...parsed, ...(file !== undefined && { file }) };
      const tree = m.readSourceTree(open.root, added);
      return {
        name: flags.name ?? tree.marketplace.name,
        offered: tree.marketplace.plugins.length,
        added,
      };
    },
  );
  m.addMarketplace(name, added);

  const result = CommandResult.success(
    `Added source '${name}' (${m.describeSource(added)}), offering ${offered} plugin${offered === 1 ? "" : "s"}`,
  );
  result.hint(`See what it offers with: stigmer marketplace show ${name}`);
  result.hint(`Install from it with:     stigmer install ${name}/<plugin>`);
  renderResult(
    result.withData({ name, source: added, plugins: offered }),
    format,
  );
}

async function runList(flags: OutputFlags): Promise<void> {
  const format = resultFormat(flags);
  const m = await import("../marketplace/index.js");
  renderResult(m.renderMarketplaceList(m.listMarketplaces()), format);
}

async function runShow(name: string, flags: OutputFlags): Promise<void> {
  const format = resultFormat(flags);
  const m = await import("../marketplace/index.js");
  const { UsageError } = await import("../errors/index.js");

  const marketplace = m.findMarketplace(name);
  if (marketplace === undefined) {
    throw new UsageError(
      `no marketplace named '${name}' is configured\n\nRun 'stigmer marketplace list' to see the configured names.`,
    );
  }
  const result = await m.withMarketplace(marketplace.source, (open) => {
    const tree = m.readSourceTree(open.root, marketplace.source);
    return m.renderMarketplaceShow(marketplace, tree, m.inspectEntries(tree));
  });
  renderResult(result, format);
}

async function runRemove(name: string, flags: OutputFlags): Promise<void> {
  const format = resultFormat(flags);
  const m = await import("../marketplace/index.js");
  const { CommandResult } = await import("../output/index.js");
  m.removeMarketplace(name);
  const result = CommandResult.success(`Removed source '${name}'`);
  result.hint(
    "Plugins installed from it stay installed; remove one with: stigmer delete plugin <name>",
  );
  renderResult(result, format);
}
