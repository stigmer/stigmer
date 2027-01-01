// The skill page's open file, kept in the router's own address: `?file=<path>`
// and `#L12-L20`, inside the hash route. Read as the location changes, so a
// link to lines on the same page moves the viewer; written in place, so Back
// leaves the page rather than stepping through every file opened. The app
// hands out no link to copy: its addresses open only inside it.

import { useCallback, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { readSkillFileAddress, skillFileAddressHash, type SkillFileAddress } from "@stigmer/react-sdk";

export interface SkillFileAddressBinding {
  readonly openFile: SkillFileAddress | undefined;
  readonly onOpenFileChange: (address: SkillFileAddress) => void;
}

export function useSkillFileAddress(): SkillFileAddressBinding {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const openFile = useMemo(() => readSkillFileAddress(new URLSearchParams(search).get("file"), hash), [search, hash]);
  const onOpenFileChange = useCallback(
    (address: SkillFileAddress) => {
      const params = new URLSearchParams(search);
      params.set("file", address.path);
      navigate({ pathname, search: `?${params.toString()}`, hash: skillFileAddressHash(address) }, { replace: true });
    },
    [navigate, pathname, search],
  );
  return { openFile, onOpenFileChange };
}
