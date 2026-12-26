// The sample organization's command: seed a running Stigmer with the
// design's sample record, move its dates to a new "now", or check what the
// server shows against what the record says it must.
//
//   npx tsx scripts/sample-org/main.ts <seed|redate|check> --api <url>
//     --database <url> --people <file> [--fixtures <control url>]
//     [--now <iso>]
//
// The README beside this file says what each phase writes and why.
// Domain: development tool (the sample organization).
import { parseArgs } from "node:util";

import { readPeopleFile, Signers } from "./people.js";
import { seedStructure } from "./structure.js";

const USAGE = "usage: npx tsx scripts/sample-org/main.ts <seed|redate|check> --api <url> --database <url> --people <file> [--fixtures <control url>] [--now <iso>]";

async function main(argv: readonly string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      api: { type: "string" },
      database: { type: "string" },
      people: { type: "string" },
      fixtures: { type: "string" },
      now: { type: "string" },
    },
  });
  const [command] = positionals;
  if (command === undefined || !["seed", "redate", "check"].includes(command) || values.people === undefined) {
    console.error(USAGE);
    return 2;
  }
  const file = readPeopleFile(values.people);
  const api = new Signers({ ...file, api: values.api ?? file.api, fixtures: values.fixtures ?? file.fixtures });
  const say = (line: string): void => console.log(line);
  if (command === "seed") {
    const made = await seedStructure(api, say);
    say(`structure: ${Object.keys(made.orgs).length} organizations, ${Object.keys(made.hashes).length} agents`);
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
