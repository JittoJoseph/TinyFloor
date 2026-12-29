"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthScreen, safeRedirect } from "@/components/auth/AuthScreen";
import { accountSeenHere } from "web-shared/lib/accountHint";
import { isDesktopApp } from "web-shared/lib/desktop";

function AuthPageContent() {
  const searchParams = useSearchParams();
  const mode = searchParams.get("mode");
  // The desktop app opens here with no mode: until this window has had an account, it's someone new (a Store install, say), not "welcome back".
  const [newInApp, setNewInApp] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the window's own storage, known only once it's here
  useEffect(() => setNewInApp(isDesktopApp() && !accountSeenHere()), []);
  const signup = mode === "signup" || mode === "register" || (!mode && newInApp);
  // Keyed by the mode: the screen starts in it, so it starts over once the window says which.
  return (
    <AuthScreen
      key={signup ? "signup" : "signin"}
      initialMode={signup ? "signup" : "signin"}
      redirect={safeRedirect(searchParams.get("redirect"))}
      byEmail={searchParams.get("with") === "email"}
    />
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={null}>
      <AuthPageContent />
    </Suspense>
  );
}
