// Which of a source's marketplace files to read, asked of the person adding it.
//
// The library says when there is something to ask (`marketplaceFileChoices`:
// the files offer different plugins); this module asks it. On a terminal the
// lists are numbered with their plugin counts and one is picked; anywhere
// else there is nobody to ask, and picking for them is what hid most of a
// catalogue, so the add refuses and names `--file` with each value it takes.

import {
  describeMarketplaceFile,
  marketplaceChoiceSentence,
} from "@stigmer/plugin-package/client";
import type { MarketplaceFileSummary } from "@stigmer/plugin-package";
import { UsageError } from "../errors/index.js";
import { chooseNumber } from "../output/choose.js";
import {
  type AddedMarketplaceSource,
  describeSource,
  sourceArgument,
} from "./config.js";

export interface ChooseFileStreams {
  readonly stdin: NodeJS.ReadStream;
  readonly stderr: NodeJS.WritableStream & { readonly isTTY?: boolean };
}

/** The file to read, or `undefined` when there is nothing to choose; refuses when nobody can answer, or nobody did. */
export async function chooseMarketplaceFile(
  source: AddedMarketplaceSource,
  files: readonly MarketplaceFileSummary[],
  format: string,
  streams: ChooseFileStreams = process,
): Promise<string | undefined> {
  if (files.length === 0) return undefined;
  const sentence = marketplaceChoiceSentence(describeSource(source), files);
  const readable = files.filter((file) => file.plugins !== undefined);

  const interactive =
    format === "human" &&
    streams.stdin.isTTY === true &&
    streams.stderr.isTTY === true;
  if (interactive) {
    const broken = files.filter((file) => file.plugins === undefined);
    const picked = await chooseNumber(
      [sentence, ...broken.map((file) => `  (${describeMarketplaceFile(file)})`)].join("\n"),
      readable.map(describeMarketplaceFile),
      { input: streams.stdin, output: streams.stderr },
    );
    if (picked !== undefined) return readable[picked]?.path;
  }

  throw new UsageError(
    [
      sentence,
      "",
      ...files.map((file) => `  - ${describeMarketplaceFile(file)}`),
      "",
      `Name the one to read: stigmer marketplace add ${sourceArgument(source)} --file <file>`,
    ].join("\n"),
  );
}
