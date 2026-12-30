import { useState } from "react";
import { ConsoleStatusChip } from "@stigmer/react-sdk/console";
import { useRunner } from "../hooks/EmbeddedRunnerContext";
import { runnerStatusLine } from "../hooks/runner-state";

/**
 * The top bar's chip that says whether agents are running on this computer.
 * The desktop app runs agents in a process of its own; when that process
 * stops or cannot start, the chip says so, with the reason the host gave,
 * and offers to start it again. Only the desktop has such a process, so the
 * chip is the desktop's words (`runnerStatusLine`) drawn by the kit's
 * `ConsoleStatusChip` in the bar's `status` slot: the words at 1024px and
 * up, the dot alone below, opening the words and the act.
 */
export function RunnerStatus() {
  const { state, restart } = useRunner();
  const [isRestarting, setIsRestarting] = useState(false);
  const line = runnerStatusLine(state);

  const onAction = () => {
    setIsRestarting(true);
    void restart().finally(() => setIsRestarting(false));
  };

  return (
    <ConsoleStatusChip
      tone={line.tone}
      label={line.label}
      detail={line.detail}
      action={line.action !== undefined ? { label: line.action, onClick: onAction, busy: isRestarting } : undefined}
    />
  );
}
