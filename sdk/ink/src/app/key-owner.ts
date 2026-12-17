// One owner of the keyboard at a time. Ink delivers every key to every
// mounted `useInput`, so a surface that needs Esc or the arrows for itself
// (an open command or completion menu, the deny reason being typed, the file
// review's per-file view, a picker) claims the keyboard while it does, and the
// session's own keys (Esc stops, Ctrl+T and Shift+Tab switch the mode, Ctrl+O
// expands) act only while nothing holds a claim.
//
// Claims stack: each surface holds its own until it lets go, so two nested
// surfaces release in any order. Outside a `KeyOwnerProvider` a claim is a
// no-op and the keys always read as free, so a component used on its own
// behaves as before.
//
// Proven by __tests__/key-owner.test.tsx.

import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";

interface KeyOwner {
  /** Whether no surface holds the keyboard. */
  readonly claims: ReadonlySet<string>;
  readonly claim: (id: string) => void;
  readonly release: (id: string) => void;
}

const NO_OWNER: KeyOwner = { claims: new Set(), claim: () => {}, release: () => {} };

const KeyOwnerContext = createContext<KeyOwner>(NO_OWNER);

/** Holds the claims of the surfaces below it. */
export function KeyOwnerProvider({ children }: { readonly children: ReactNode }): React.ReactElement {
  const [claims, setClaims] = useState<ReadonlySet<string>>(new Set());
  // Stryker disable next-line ArrayDeclaration: the callbacks read nothing from the render, so any dependency list keeps them alike
  const claim = useCallback((id: string) => setClaims((held) => (held.has(id) ? held : new Set([...held, id]))), []);
  const release = useCallback(
    (id: string) =>
      setClaims((held) => {
        const next = new Set(held);
        return next.delete(id) ? next : held;
      }),
    // Stryker disable next-line ArrayDeclaration: as above
    [],
  );
  const owner = useMemo(() => ({ claims, claim, release }), [claims, claim, release]);
  return React.createElement(KeyOwnerContext.Provider, { value: owner }, children);
}

/** Holds the keyboard while `active`, and lets go when it is not or the component unmounts. */
export function useKeyClaim(active: boolean): void {
  useKeyClaimWithAvailability(active);
}

/** A prompt can listen while it owns the keys itself, but must yield to other claims. */
export function useKeyClaimWithAvailability(active: boolean): boolean {
  const id = useId();
  const { claims, claim, release } = useContext(KeyOwnerContext);
  useEffect(() => {
    if (!active) return;
    claim(id);
    return () => release(id);
  }, [active, claim, release, id]);
  return claims.size === 0 || (claims.size === 1 && claims.has(id));
}

/** Whether no surface holds the keyboard, so the session's own keys may act. */
export function useKeysFree(): boolean {
  return useContext(KeyOwnerContext).claims.size === 0;
}
