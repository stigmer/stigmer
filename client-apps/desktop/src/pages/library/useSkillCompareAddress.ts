// The skill page's comparison, kept in the router's own address:
// `?compare=2..3`, each side a version's number or the start of its hash.
// Read as the location changes, so Back closes a comparison. Opening and
// closing it is a step in the history; picking other versions in it replaces
// the step. The file open in it is the page's `?file=`, which starts over as a
// comparison opens or closes.

import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { readSkillCompareAddress, skillCompareParam, type SkillCompareAddress } from "@stigmer/react-sdk";

export interface SkillCompareAddressBinding {
  readonly compare: SkillCompareAddress | null;
  readonly onCompareChange: (compare: SkillCompareAddress | null) => void;
}

export function useSkillCompareAddress(): SkillCompareAddressBinding {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const compare = readSkillCompareAddress(new URLSearchParams(search).get("compare"));
  const onCompareChange = useCallback(
    (next: SkillCompareAddress | null) => {
      const params = new URLSearchParams(search);
      const opening = (next === null) !== (compare === null);
      if (next === null) params.delete("compare");
      else params.set("compare", skillCompareParam(next));
      if (opening) params.delete("file");
      const query = params.toString();
      navigate({ pathname, search: query === "" ? "" : `?${query}` }, { replace: !opening });
    },
    [navigate, pathname, search, compare],
  );
  return { compare, onCompareChange };
}
