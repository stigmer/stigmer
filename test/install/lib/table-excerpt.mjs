/**
 * A page's excerpt of a command's table output, held to what the command
 * really prints: the self-hosting pages show what a healthy stack prints
 * after their health check (`docker compose ps -a` on the Docker Compose
 * page, `kubectl get stigmer` on the Kubernetes one), and the smoke that
 * brings that stack up compares its own output with the page's text block
 * (test/install/smoke-compose.mjs, test/install/smoke-operator.mjs), so the
 * page cannot show a state the stack no longer reaches.
 *
 * Both commands pad a table into columns with spaces. A row is split at the
 * header's column starts, never at spaces, because a value may hold one
 * (the operator's EDITION is "open source", a MESSAGE is a sentence). Each
 * table is split by its own header, so the page's excerpt and the real
 * output may pad differently.
 *
 * What changes from run to run is set aside, never matched loosely: a
 * column named in `ignore` is not compared at all (a version, an age), and a
 * column given a `normalize` function is compared after it (Docker's status
 * without its elapsed time, a message with the smoke's namespace for the
 * page's). Rows are matched by their `key` column, both ways: a row the page
 * shows that the stack does not print fails, and so does one the stack
 * prints that the page leaves out.
 *
 * Plain node, no dependencies, like its neighbours.
 */

/**
 * The header and rows of a padded table, each row by its header's names.
 * Blank lines are skipped; a header name never holds a space. A row longer
 * than the header keeps its tail in the last column.
 */
export function parseTable(text) {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error("no table: the text is empty");
  const [head, ...body] = lines;
  const starts = [...head.matchAll(/\S+/g)].map((match) => ({ name: match[0], at: match.index }));
  const rows = body.map((line) =>
    Object.fromEntries(
      starts.map(({ name, at }, i) => {
        const end = i + 1 < starts.length ? starts[i + 1].at : undefined;
        return [name, line.slice(at, end).trim()];
      }),
    ),
  );
  return { header: starts.map(({ name }) => name), rows };
}

/**
 * What a `docker compose ps` STATUS says about the container, without its
 * elapsed time: "Up 2 minutes (healthy)" is "Up (healthy)", "Up About a
 * minute" is "Up", "Exited (0) 3 minutes ago" is "Exited (0)". Any other
 * status is returned whole, so it never matches a healthy one by accident.
 */
export function composeStatus(status) {
  const state = /^(Up|Exited \(\d+\))(?=\s|$)/.exec(status)?.[1];
  if (state === undefined) return status;
  const health = /\((healthy|unhealthy|health: starting)\)/.exec(status)?.[0];
  return health === undefined ? state : `${state} ${health}`;
}

/**
 * Each way `actual` differs from the page's `expected` excerpt, as a line
 * naming the row and the column; none when they agree. Both are table text.
 * `key` is the column rows are matched by; `ignore` lists the columns set
 * aside; `normalize` maps a column to what is compared of it.
 */
export function excerptDiff(expected, actual, { key, ignore = [], normalize = {} }) {
  const want = parseTable(expected);
  const got = parseTable(actual);
  const problems = [];
  const missingColumns = want.header.filter((name) => !got.header.includes(name));
  if (missingColumns.length > 0) problems.push(`the output has no column ${missingColumns.join(", ")} (its header: ${got.header.join(" ")})`);
  if (!want.header.includes(key)) throw new Error(`the excerpt has no ${key} column to match rows by`);
  const byKey = (rows) => new Map(rows.map((row) => [row[key], row]));
  const gotRows = byKey(got.rows);
  const wantRows = byKey(want.rows);
  const seen = (column, value) => (normalize[column] ?? ((v) => v))(value ?? "");
  for (const [name, row] of wantRows) {
    const other = gotRows.get(name);
    if (other === undefined) {
      problems.push(`${key} ${name}: the page shows it, the output has no such row`);
      continue;
    }
    for (const column of want.header) {
      if (column === key || ignore.includes(column) || missingColumns.includes(column)) continue;
      const shown = seen(column, row[column]);
      const printed = seen(column, other[column]);
      if (shown !== printed) problems.push(`${key} ${name}: ${column} is "${printed}" in the output, "${shown}" on the page`);
    }
  }
  for (const name of gotRows.keys()) {
    if (!wantRows.has(name)) problems.push(`${key} ${name}: the output prints it, the page leaves it out`);
  }
  return problems;
}
