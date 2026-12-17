// Whether a create was refused because the organization already has something
// of that name: the server's duplicate check, which a create always passes
// through and which changes nothing when it refuses.
//
// Draws nothing, so a hook may import it; what a New page says about it is
// `form/NameTaken.tsx`.

import { StigmerError } from "@stigmer/client";

/** Whether the server refused a create because the name is taken. */
export function isNameTaken(error: unknown): error is StigmerError {
  return error instanceof StigmerError && error.code === "already-exists";
}
