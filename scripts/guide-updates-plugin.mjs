// The published setup guide decides whether the empty-folder walk can
// start with an older plugin. Read it as data, without loading the package.
import { readFileSync } from "node:fs";

const guide = readFileSync(0, "utf8");
if (!guide.trim()) throw new Error("the published setup guide is empty");
const updates = guide.includes("claude plugin marketplace update stigmer") &&
  guide.includes("claude plugin update stigmer@stigmer");
console.log(`stale-plugin=${updates}`);
