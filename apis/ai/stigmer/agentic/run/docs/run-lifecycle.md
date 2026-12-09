# Run Lifecycle

The phase state machine for Run — all phases, transitions, and lifecycle control operations.

---

## Phase State Machine

Every Run moves through a defined set of phases. The phase is stored in `status.phase` and updated in real time.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                          RUN_PENDING                                          │
│              (created, queued, waiting for a worker to pick up)               │
└─────────────────────────────────┬────────────────────────────────────────────┘
                                   │ worker picks up
                                   ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         RUN_IN_PROGRESS                        ◄─────────────┼───────────────┐
│                    (agent is actively processing)                             │               │
└──────────┬─────────────────┬────────────────┬──────────────────┬─────────────┘               │
           │                 │                │                  │                              │
    pause()│      interrupt()│    a tool call │        success   │          every waiting call  │
           │       (session) │    asks        │                  │          answered            │
           ▼                 ▼                ▼                  ▼                              │
┌──────────────────┐  ┌──────────────┐  ┌──────────────────────────────┐                      │
│ RUN_PAUSED       │  │RUN_          │  │ RUN_WAITING_FOR_             │──────────────────────┘
│ (checkpoint      │  │CANCELLED     │  │ APPROVAL                     │
│  saved, resumable│  │(graceful,    │  │ (waiting for a person's      │
│  via resume())   │  │ terminal)    │  │  answer; non-terminal)       │
└──────────┬───────┘  └──────────────┘  └──────────────────────────────┘
           │
    resume()│                             ┌────────────────────────────────┐
           │                              │       RUN_FAILED               │
           └──────────────────────────►   │  (an error, a stall, or a      │
                    (back to IN_PROGRESS) │   recovery given up)           │
                                          └───────────────┬────────────────┘
                                                          │ recover()
                                                          ▼
                                             (back to IN_PROGRESS,
                                              from last checkpoint)

          ┌────────────────────────────────────────────────────────────────┐
          │                    RUN_TERMINATED                               │
          │  (stopped by the platform: the cost cap or the tool-call limit, │
          │   or a force-kill via terminate())                              │
          └────────────────────────────────────────────────────────────────┘

          ┌────────────────────────────────────────────────────────────────┐
          │                    RUN_COMPLETED                                │
          │            (agent finished successfully, terminal)              │
          └────────────────────────────────────────────────────────────────┘
```

The session's `interrupt` also stops a turn that is pending, waiting for an answer or paused; each ends `RUN_CANCELLED`.

---

## Phase Reference

| Phase | Enum Value | Terminal? | Description |
|---|---|---|---|
| `RUN_PENDING` | 1 | No | Created, waiting for a worker to start processing. |
| `RUN_IN_PROGRESS` | 2 | No | Agent is actively processing the message. |
| `RUN_COMPLETED` | 3 | **Yes** | Agent finished successfully. |
| `RUN_FAILED` | 4 | **Yes** | Agent encountered an error, stalled with nothing owed by its model, or ran out of recoveries (see [A turn outlives its runner](#a-turn-outlives-its-runner)). Can be recovered. |
| `RUN_CANCELLED` | 5 | **Yes** | Stopped by the session's `interrupt`. Cannot be recovered. |
| `RUN_WAITING_FOR_APPROVAL` | 6 | No | A tool call waits for a person's answer. See [hitl-approvals.md](hitl-approvals.md). |
| `RUN_PAUSED` | 7 | No | Temporarily stopped via `pause`. Checkpoint saved. Can be resumed. |
| `RUN_TERMINATED` | 8 | **Yes** | Stopped by the platform: the cost cap, the tool-call limit or the turn's length, or a force-kill via `terminate`. Cannot be recovered. |

**Terminal states** — once reached, the phase does not change again:
- `COMPLETED`, `FAILED`, `CANCELLED`, `TERMINATED`

**Non-terminal states** — run can continue from these:
- `PENDING`, `IN_PROGRESS`, `WAITING_FOR_APPROVAL`, `PAUSED`

`status.stop_cause` says in one word why a turn stopped (`budget_reached`, `timeout`, `infrastructure`, `platform_stop`, `user`, `model_error`, `failed`, `eval_stopped`, `review_resolved`); it is empty while the turn works and when it ended on its own.

A turn may wait for approval, and be paused and resumed, any number of times, as long as each ask is answered and each pause resumed. A turn that waits or is paused so many times that it can't go on as one turn (roughly 2,500 answered asks or pauses or more) ends `RUN_TERMINATED`, with stop cause `budget_reached`, stop detail `turn_length`, and an error that says to send a message to carry on. What it finished is kept, and the session's next message carries on from there.


### A turn waits for a sandbox with room

A turn that runs in a provisioned sandbox (a session whose execution target is `CLOUD`) gets its sandbox before its runner starts. When the sandbox fleet has no room for it, the turn waits instead of failing:

- **The run stays `RUN_PENDING`,** with `status.setup_progress.current_phase` "Waiting for a sandbox". A run started again with `recover` waits the same way, back in `RUN_PENDING`.
- **The wait is live on the session's stream:** `RunLiveness.awaiting_sandbox_for` says how long the turn has waited, sent by the server each time the fleet answers that it has no room.
- **It starts as soon as room appears,** however long that takes within the server's limit (`STIGMER_SANDBOX_WAIT_SECONDS`, 15 minutes by default).
- **A wait past the limit ends the run** `RUN_FAILED`, with stop cause `infrastructure`, stop detail `no_sandbox_room`, and an error that says every sandbox was busy and nothing was lost.
- **A pause takes no sandbox,** and the wait starts over on `resume`; a `cancel` ends the wait as it ends a working turn.

Only a driver whose fleet can be full says it has no room (the `substrate` driver); with any other, a turn starts as before.

A turn whose sandbox is stopped for using more memory than it's allowed (the `substrate` driver) ends `RUN_FAILED`, with stop cause `failed`, stop detail `sandbox_out_of_memory`, and an error that says the sandbox ran out of memory, instead of running the same command again. The server learns of the stop when the turn's runner stops reporting, so the run ends about two minutes after it. The sandbox is put back to its last snapshot in storage, so recent changes to its files may be gone, and the session's next turn wakes it as usual.

A sandbox started by another release of the server is moved to the current runner, with its files, before the turn's runner starts. When its files can't be moved (the `substrate` driver, after a release that changed the sandbox's disk layout), the turn ends at once, `RUN_FAILED` with stop cause `failed` and stop detail `internal`, and an error that says the conversation's sandbox is from another release and to start a new conversation.

### A turn outlives its runner

A turn is not ended by what happens to the machine running it. When its runner drains (a deploy, the platform moving it), dies, loses its model provider mid-reply, or has its connection ended by the agent's vendor, the turn stays `RUN_IN_PROGRESS` and continues on the next runner from where it was:

- **The step that was running finishes, when the runner can wait for it.** A draining runner lets its running tool finish within its grace and stops at the next step boundary. A runner killed outright loses the step it was in, and the next runner runs that step again.
- **The agent is never handed the task again.** It resumes its own saved work, or gets a summary of what the run already did, never the original request a second time.
- **The conversation says once why the turn paused.** Examples: "The runner is restarting; this turn continues on the next one." or "The model stopped answering; this turn continues from where it was."
- **The spending limit covers the whole task.** A run continuing after a restart, a lost runner or a stall keeps its cost count; see `RunConfig.max_cost_usd`.
- **The turn's file changes stay one change set,** to keep or undo as a whole.

The platform keeps continuing a turn while it recovers fewer than ten times within any hour. Past that, or when no runner picks the turn up within five minutes, the run ends `RUN_FAILED`, and its error and stop cause say why: `infrastructure` after a drain, the stall's own error with `timeout` after a stall its model owed, and the cut connection's error with `failed` after a vendor ended it. A stall with nothing owed by the model (a harness wedged before it did anything) ends `RUN_FAILED` at once, with stop cause `timeout`.

### One turn at a time, and messages sent while it works

A session runs one turn at a time. `RunCommandController.sendMessage` sends a person's message to a session:

- **Nothing holds the session:** the message starts a turn at once, as `create` does.
- **A turn works (`RUN_PENDING` or `RUN_IN_PROGRESS`):** the message waits in the session's queue, its `user.message` stored with no run and no `processed_at`. The working turn reads it at its next step, where its harness can (Stigmer's own before its next model call; Claude Agent with the result of the tool call it is running), or as one more round before it completes. A message left once the turn ends starts the next turn. It is never a second run beside the first.
- **A turn waits for an answer, or is paused:** the message is refused (`FAILED_PRECONDITION`): answer the call, or resume, first.

A message is read by a turn sent with the same authority (the same sender, recording the same person); another sender's waits for a turn of its own. `create` on a session with an unfinished turn is refused (`SESSION_TURN_UNFINISHED`); so are `resume` and `recover` while another turn of the session is unfinished. A stop (`interrupt`, `terminate`) drops the messages still waiting: they stay listed, never read.
---

## Lifecycle Control Operations

A turn is stopped through its session and controlled through the run: `interrupt` on the session, and `terminate`, `pause`, `resume` and `recover` on `RunCommandController`. Each is idempotent — calling it on a run already in the target state succeeds as a no-op.

### `interrupt` — Graceful Stop (Session)

`SessionCommandController.interrupt` records a `user.interrupt` in the session's log and stops every unfinished turn of the conversation: queued, working, waiting for an answer or paused. Each ends `RUN_CANCELLED` with `stop_cause` `user`, and the session goes idle with `end_turn`. Files undone in a turn that waited are put back at once. It needs `can_edit` on the session.

```bash
stigmer runs cancel run_abc123
```

`stigmer runs cancel` interrupts the run's session and names every turn it stopped.

**After an interrupt:**
- The run is terminal and cannot be recovered
- To continue the work, send the session a new message

---

### `terminate` — Force Kill

Force-stops the run immediately. The agent receives no signal and cannot clean up. Use this only for stuck or unresponsive agents.

```bash
stigmer runs terminate run_abc123 --reason "Stuck for 30 min, not responding to interrupt"
```

**Preconditions:**
- Run must be in `RUN_PENDING` or `RUN_IN_PROGRESS`
- Cannot terminate terminal runs

**What happens:**
1. The run's workflow is stopped without a signal to the agent
2. In-progress tool calls are stopped abruptly
3. The checkpoint may be incomplete
4. `status.phase` → `RUN_TERMINATED`
5. `status.completed_at` is set

---

### Interrupt vs. Terminate

| Aspect | `interrupt` (session) | `terminate` |
|---|---|---|
| Signal sent to agent | Yes — agent can handle it | No — immediate kill |
| Scope | Every unfinished turn of the session | This run |
| Checkpoint | Saved gracefully | May be incomplete |
| Use case | Normal / planned stop | Stuck or unresponsive agent |
| Recovery possible? | No (terminal) | No (terminal) |

---

### `pause` — Temporary Stop

Stops the agent at its current checkpoint. The run is not terminal; it waits for `resume` without consuming compute.

```bash
stigmer runs pause run_abc123 --reason "Reviewing progress before continuing"
```

**Preconditions:**
- Run must be in `RUN_PENDING` or `RUN_IN_PROGRESS`
- Cannot pause terminal or already-paused runs

**What happens:**
1. The running activity is cancelled gracefully and the checkpoint is saved
2. `status.phase` → `RUN_PAUSED`
3. `status.completed_at` is **not** set (run is not finished)

A turn that ends at the moment it is paused (it finished, or reached a limit) is left as it ended, and `pause` returns it so.

---

### `resume` — Continue from Pause

Continues a paused run from the checkpoint where it stopped.

```bash
stigmer runs resume run_abc123
```

**Preconditions:**
- Run must be in `RUN_PAUSED`

**What happens:**
1. The activity is re-invoked on the same thread and loads the checkpoint
2. `status.phase` → `RUN_IN_PROGRESS`
3. Agent continues from exactly where it was paused

A turn too long to go on as one turn ends at the resume instead, as `RUN_TERMINATED` / `turn_length`; `resume` then returns the run as it ended, and the session's next message carries on.

---

### Pause vs. Interrupt

| Aspect | `pause` | `interrupt` (session) |
|---|---|---|
| Terminal state? | No | Yes |
| Can resume? | Yes (via `resume`) | No |
| Checkpoint saved? | Yes | Best-effort |
| Use case | Temporary stop, review | Permanent stop |

---

### `recover` — Resume from Failure

`RunCommandController.recover` retries a `FAILED` run from its last checkpoint. Completed work is preserved — successful tool calls are not re-executed. The CLI has no command for it; call the RPC.

**Preconditions:**
- Run must be in `RUN_FAILED`
- `TERMINATED` runs cannot be recovered (incomplete checkpoint)
- `CANCELLED` runs cannot be recovered (intentional user action)

**What happens:**
1. A fresh workflow starts for the run; the activity is re-invoked on the same thread and loads the checkpoint
2. `status.phase` → `RUN_IN_PROGRESS`
3. `status.completed_at` and `status.error` are cleared
4. Agent continues from where it failed — completed tool calls are not re-executed

**When to use recover:**
- Agent failed due to a transient error (network timeout, rate limit)
- An external API was down but is now available
- A bug was fixed and the agent should continue without losing its progress

---

## Observability

The run phase is reflected in:

- `status.phase` on every `get` response
- The session's log: every phase change of a run is a `stigmer.run.status` event (with the stop cause and error once the turn ends), read with the session's `listEvents` or followed with `streamEvents`; see the [Session docs](../../session/docs/README.md)
- `status.started_at` and `status.completed_at` timestamps for duration measurement
- `status.error` populated on `FAILED` and `TERMINATED` with the failure reason

What the agent did inside the turn — its messages, tool calls and their results — is the session's log too, not a field of the run.
