An Eval is an agent's set of test cases: an `evals/` folder in Claude Code's
plugin-eval format, pushed whole. Each case is a request a user might type, plus
checks such as "the reply mentions the renamed function" or a pass-or-fail
rubric for an AI judge. Every agent keeps one set, reached through the agent and
deleted with it: whoever may edit the agent changes its cases, and its viewers
in its own organization read them.

Every push of a changed folder is a new version, reachable by its digest or by a
tag; pushing the same folder again changes nothing. A push names the version it
was prepared from, so one that would overwrite a case someone saved since is
refused unless forced. Push with `stigmer push eval <dir> --agent <agent>`, see
the cases with `stigmer get eval --agent <agent>`, and get a version back with
`stigmer download eval --agent <agent>`.

An eval run on an agent runs the agent's own cases by default, beside the
plugins it runs: `stigmer eval run --agent <agent>`, or Run evals in the agent's
Quality tab.
Its cases run on the agent with its own instructions and the plugins it
attaches; a mock folder stands in for the agent's server of that name, or a
plugin's server by the name the turn gives it (`plugin_<plugin>_<server>`), and
a mock that names no server of the agent is listed as not used. The eval run is
stamped with the evals' version, so its results stay tied to the cases that
produced them.

A conversation that went wrong becomes one of its agent's cases: **Make a test
case** on the run in the console, or `stigmer runs to-eval-case <run> --add`,
adds it as a new version. The case resumes the conversation before the bad turn,
its tool answers stand in for the real servers, and its rubric starts from why
the run went wrong. The shape below is what `get` returns.

```yaml
apiVersion: agentic.stigmer.ai/v1
kind: Eval
metadata:
  name: Evals
  slug: agt-01j5q3k7m8r2s4tnz2hfp0q0c3
  org: acme
  version:
    id: 3f1c0e9a7b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e
    message: 9c2e4b7
spec:
  tag: stable
  agent_id: agt_01j5q3k7m8r2s4tnz2hfp0q0c3
status:
  digest: 3f1c0e9a7b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e
  case_count: 2
  case_tags: [variances]
  cases:
    - case_name: over-budget-account
      path: over-budget-account
      case_tags: [variances]
    - case_name: unmapped-ledger-line
      path: unmapped-ledger-line
  mock_servers: [ledger]
```
