"use client";

// The skill page's comparison, kept in the page's own address:
// `?compare=2..3`, each side a version's number or the start of its hash. Read
// as the address changes, so a link to a comparison opens it and Back closes
// it. Opening and closing a comparison is a step in the history; picking
// other versions in it replaces the step. The file open in it is the page's
// `?file=`, which starts over as a comparison opens or closes.

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { readSkillCompareAddress, skillCompareParam, type SkillCompareAddress } from "@stigmer/react-sdk";

export interface SkillCompareAddressBinding {
  readonly compare: SkillCompareAddress | null;
  readonly onCompareChange: (compare: SkillCompareAddress | null) => void;
}

export function useSkillCompareAddress(): SkillCompareAddressBinding {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const compare = readSkillCompareAddress(params.get("compare"));
  const onCompareChange = useCallback(
    (next: SkillCompareAddress | null) => {
      const query = new URLSearchParams(params.toString());
      const opening = (next === null) !== (compare === null);
      if (next === null) query.delete("compare");
      else query.set("compare", skillCompareParam(next));
      if (opening) query.delete("file");
      const url = `${pathname}${query.size > 0 ? `?${query.toString()}` : ""}`;
      if (opening) router.push(url);
      else router.replace(url, { scroll: false });
    },
    [params, pathname, router, compare],
  );
  return { compare, onCompareChange };
}
