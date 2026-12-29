"use client";

import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { analyticsConfigured, trackOutcome, withPostHog } from "web-shared/lib/analytics";
import { api, type ProfileChanges, type SessionUser } from "web-shared/lib/api";
import { readIdentity } from "@/lib/identity";
import { browserZone } from "@/lib/timeZone";
import { setMusicOwner } from "@/lib/music";
import { adoptMyNote } from "@/lib/floor";
import { handTicket } from "@/lib/handedTicket";
import { posthogLog } from "@/lib/posthog-log";
import { recallSession, rememberSession } from "web-shared/lib/session-hint";
import { rememberAccount } from "web-shared/lib/accountHint";

interface AuthContextType {
  user: SessionUser | null;
  /** Until the session is known, and while a new account takes on the name this browser already had. */
  isLoading: boolean;
  /** Signed in, as an account or a guest. */
  isAuthenticated: boolean;
  isGuest: boolean;
  /** Signed in with an account (not a guest). */
  hasAccount: boolean;
  /** Signs in with the code emailed to the address, making the account the first time. */
  signInWithCode: (email: string, code: string) => Promise<{ user: SessionUser; created: boolean }>;
  /** `method` says which way in, for PostHog: the button ("google") or One Tap ("google_one_tap"). */
  signInWithGoogle: (from: { code: string } | { credential: string }, method?: string) => Promise<{ user: SessionUser; created: boolean }>;
  continueAsGuest: (details: { name: string; character: string; turnstileToken: string }) => Promise<SessionUser>;
  signOut: () => Promise<void>;
  updateProfile: (changes: ProfileChanges) => Promise<SessionUser>;
  /** Your photo or colour changed (the API has it already): shown everywhere at once. */
  setFace: (face: string) => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  // Your status note comes with your account; the floor and your menu read it from there.
  useEffect(() => adoptMyNote(user && !user.guest ? (user.status ?? null) : null), [user]);
  const [isLoading, setIsLoading] = useState(true);
  const [introduceFailed, setIntroduceFailed] = useState(false);
  const identified = useRef<{ id: string; guest: boolean } | null>(null);

  useLayoutEffect(recallSession, []);
  // What you play shows on your card; yours is refreshed the moment it changes.
  useEffect(() => setMusicOwner(user?.id ?? null), [user?.id]);
  useEffect(() => {
    if (isLoading) return;
    rememberSession(!!user);
    // An account's, not a guest's: the site's pages keep One Tap away from it (components/auth/GoogleOneTap).
    rememberAccount(!!user && !user.guest);
  }, [isLoading, user]);

  // Offline or the API is down: treated as signed out, and pages that need a
  // session say so when their own requests fail.
  const refresh = useCallback(
    () =>
      api.session().then(
        ({ user: current }) => {
          setUser(current);
          setIsLoading(false);
        },
        () => {
          setUser(null);
          setIsLoading(false);
        },
      ),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    api.session().then(
      ({ user: current }) => {
        if (cancelled) return;
        setUser(current);
        setIsLoading(false);
      },
      () => {
        if (cancelled) return;
        setUser(null);
        setIsLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep PostHog's persisted browser identity in sync with the authenticated
  // session. This runs after initial session restoration as well as sign-in.
  const identify = useCallback((next: SessionUser | null) => {
    const before = identified.current;
    if (!analyticsConfigured || before?.id === next?.id) return;
    identified.current = next && { id: next.id, guest: next.guest };

    if (before) {
      withPostHog((posthog) => {
        // A guest who makes an account is the same person: their first visit, and so where they came from, stays.
        const first = before.guest && next ? posthog.get_property("$initial_person_info") : null;
        posthog.reset();
        if (first) posthog.register({ $initial_person_info: first });
      });
    }
    if (!next) return;

    const traits = {
      ...(next.email ? { email: next.email } : {}),
      name: next.displayName,
      guest: next.guest,
    };
    withPostHog((posthog) => posthog.identify(next.id, traits));
  }, []);
  useEffect(() => identify(user), [identify, user]);

  // An account by code or by Google. PostHog hears who it is first, so the
  // sign-up is already theirs, with where they came from.
  const signedIn = useCallback(
    (next: SessionUser, created: boolean, method: string) => {
      setUser(next);
      identify(next);
      if (created) trackOutcome("account_signed_up", { method }, { sign_in_method: method });
      else withPostHog((posthog) => posthog.capture("account_signed_in", { sign_in_method: method }));
    },
    [identify],
  );

  // A new account in a browser that has walked in before (as a guest, say) is
  // who it was then: that name and character are its introduction, so the
  // first door doesn't ask again. They can change either on their account.
  // Until then it counts as loading, so the first door isn't shown for a moment and taken away.
  const introducing = !!user && !user.guest && user.introduced === false;
  const known = useMemo(() => (introducing ? readIdentity() : null), [introducing]);
  const autoIntroducing = !!known?.name.trim() && !introduceFailed;
  useEffect(() => {
    if (!known || !known.name.trim()) return;
    let cancelled = false;
    api.updateMe({ displayName: known.name.trim(), character: known.character, introduced: true }).then(
      ({ user: next }) => !cancelled && setUser(next),
      () => !cancelled && setIntroduceFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [known]);

  // Until someone picks a zone, theirs is this browser's: said once when it
  // differs from the one kept, so their local time is right for everyone.
  const zoneSent = useRef<string | null>(null);
  useEffect(() => {
    if (!user || user.timeZoneAuto === false) return;
    const zone = browserZone();
    const key = `${user.id} ${zone}`;
    if (!zone || zone === user.timeZone || zoneSent.current === key) return;
    zoneSent.current = key;
    api.updateMe({ detectedZone: zone }).then(({ user: next }) => setUser(next), () => {});
  }, [user]);

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      isLoading: isLoading || autoIntroducing,
      isAuthenticated: !!user,
      isGuest: user?.guest ?? false,
      hasAccount: !!user && !user.guest,
      signInWithCode: async (email, code) => {
        const { user: next, created } = await api.verifyCode({ email, code });
        // The same code makes an account the first time, so a new one counts as a sign-up.
        signedIn(next, created, "email");
        if (!created) posthogLog.info("Account sign-in completed");
        return { user: next, created };
      },
      signInWithGoogle: async (from, method = "google") => {
        const { user: next, created } = await api.signInWithGoogle(from);
        // Most accounts are made this way, so a new one counts as a sign-up, not a sign-in.
        signedIn(next, created, method);
        return { user: next, created };
      },
      continueAsGuest: async (details) => {
        const { user: next, lobby } = await api.continueAsGuest(details);
        // The demo office's floor, which they're walking onto, takes the ticket that came with them.
        if (lobby) handTicket(lobby);
        setUser(next);
        return next;
      },
      signOut: async () => {
        try {
          await api.signOut();
        } finally {
          withPostHog((posthog) => posthog.reset());
          identified.current = null;
          setUser(null);
        }
      },
      updateProfile: async (changes) => {
        const { user: next } = await api.updateMe(changes);
        setUser(next);
        return next;
      },
      setFace: (face) => setUser((now) => (now ? { ...now, face } : now)),
      refresh,
    }),
    [user, isLoading, autoIntroducing, refresh, signedIn],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Who's signed in, where there may be no one to ask (a page outside the app): null there. */
export function useAuthIfAny(): AuthContextType | null {
  return useContext(AuthContext) ?? null;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
