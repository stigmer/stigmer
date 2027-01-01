"use client";

// The skill page's open file, kept in the page's own address: `?file=<path>`
// and `#L12-L20`. Read as the address changes, never once at mount, so a link
// to lines on the same page moves the viewer; written in place (no new
// history entry per file), so Back leaves the page rather than stepping
// through every file opened.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { readSkillFileAddress, skillFileAddressHash, type SkillFileAddress } from "@stigmer/react-sdk";

function currentHash(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function urlFor(address: SkillFileAddress): URL {
  const url = new URL(window.location.href);
  url.searchParams.set("file", address.path);
  url.hash = skillFileAddressHash(address);
  return url;
}

export interface SkillFileAddressBinding {
  readonly openFile: SkillFileAddress | undefined;
  readonly onOpenFileChange: (address: SkillFileAddress) => void;
  readonly fileHref: (address: SkillFileAddress) => string;
}

export function useSkillFileAddress(): SkillFileAddressBinding {
  const file = useSearchParams().get("file");
  const [hash, setHash] = useState(currentHash);
  useEffect(() => {
    const read = () => setHash(currentHash());
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
    };
  }, [file]);

  const openFile = useMemo(() => readSkillFileAddress(file, hash), [file, hash]);
  const onOpenFileChange = useCallback((address: SkillFileAddress) => {
    const url = urlFor(address);
    // No state of our own: Next copies its router's state into the entry, and
    // a state already carrying Next's marker would skip the update, leaving
    // `useSearchParams` on the old file.
    window.history.replaceState(null, "", url);
    setHash(url.hash);
  }, []);
  const fileHref = useCallback((address: SkillFileAddress) => urlFor(address).toString(), []);
  return { openFile, onOpenFileChange, fileHref };
}
