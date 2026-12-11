"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { ApiError } from "web-shared/lib/api";
import { character as cleanCharacter, readIdentity, saveIdentity } from "@/lib/identity";
import { randomPersona } from "@/lib/names";
import { track } from "web-shared/lib/analytics";
import { EntryHeader, EntryShell, doorButtonClass } from "./EntryShell";
import { NameField } from "./NameField";
import { DoorScene, LookPicker, StageCharacter } from "./DoorScene";
import { ActionButton } from "@/components/ui/Action";
import { ErrorNote } from "./ErrorNote";
import { Turnstile, useTurnstileToken } from "@/components/auth/Turnstile";
import { Agree } from "@/components/legal/Agree";

/**
 * The demo office's door: one press and they're on the floor, as a guest
 * (docs/analytics.md). Who they'll be is filled in, a character and a name
 * that suits it (or the name they used last time), with a die for someone
 * else; the character stands on the blue half, the looks in a row under it. Anyone
 * with a session walks straight in as the character on their account.
 */
export function WalkIn({
  title,
  subtitle,
  backHref = "/",
  onReady,
  presence,
}: {
  title: string;
  subtitle?: string;
  /** Under the button: who is in there now. */
  presence?: React.ReactNode;
  backHref?: string;
  onReady: () => void;
}) {
  const t = useTranslations("entry");
  const tAuth = useTranslations("auth");
  const tc = useTranslations("common");
  const pathname = usePathname();
  const { user, isLoading, continueAsGuest } = useAuth();

  const [typedName, setTypedName] = useState<string | null>(null);
  const [pickedCharacter, setPickedCharacter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const turnstile = useTurnstileToken();
  // Who the door offers. Random, so it's only shown once the session is known:
  // the server's page, and the first render, show neither (the floor waits for ready).
  const [persona, setPersona] = useState(randomPersona);
  // How many times the die was rolled.
  const [rolls, setRolls] = useState(0);

  const ready = !isLoading;
  // What this browser remembers is only read once the session is known, so the
  // first render still matches what the server sent. A name used before is
  // offered until the die is rolled.
  const saved = ready ? readIdentity() : { name: "", character: "Adam" };
  const remembered = rolls === 0 && !!saved.name;
  const name = typedName ?? (!ready ? "" : remembered ? saved.name : persona.name);
  const character = cleanCharacter(pickedCharacter ?? persona.character);

  const roll = () => {
    setPersona((current) => randomPersona(current));
    setTypedName(null);
    setPickedCharacter(null);
    setRolls((count) => count + 1);
  };
  const trimmed = name.trim();

  // Someone new at the door, once: where the demo's funnel starts in the app (docs/analytics.md).
  const seen = useRef(false);
  useEffect(() => {
    if (!ready || user || seen.current) return;
    seen.current = true;
    track("door_viewed", { door: "demo" });
  }, [ready, user]);

  const walkIn = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");

    const pressed = Date.now();
    try {
      const token = await turnstile.waitForToken();
      // How long the press waited on the bot check, and how long the check took.
      const waited = { waited_ms: Date.now() - pressed, check_ms: turnstile.checkMs() };
      if (!token) {
        track("door_failed", { door: "demo", reason: "turnstile", ...waited });
        setError(tAuth("errors.turnstile"));
        return;
      }
      await continueAsGuest({ name: trimmed, character, turnstileToken: token });
      saveIdentity({ name: trimmed, character });
      // Whether they kept what the door offered: the name, and the character.
      track("guest_session_started", {
        door: "demo",
        name: typedName !== null ? "typed" : remembered ? "remembered" : "suggested",
        character: pickedCharacter === null ? "offered" : "chosen",
        rolls,
        ...waited,
      });
      onReady();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      track("door_failed", { door: "demo", reason: code || "unknown" });
      setError(
        code === "network"
          ? tAuth("errors.network")
          : code.startsWith("turnstile")
            ? tAuth("errors.turnstile")
            : code === "slow_down"
              ? tAuth("errors.too_many_attempts")
              : tAuth("errors.generic"),
      );
      turnstile.reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <EntryShell
      backHref={backHref}
      backLabel={tc("back")}
      header={<EntryHeader title={title} subtitle={subtitle} />}
      scene={
        // Who you'll be, big and turning on its tile, and the looks to choose from under it.
        <DoorScene below={ready ? <LookPicker value={character} onChange={setPickedCharacter} /> : <div className="h-[60px]" />}>
          {ready ? <StageCharacter character={character} /> : <div className="size-[200px] lg:size-[300px]" />}
        </DoorScene>
      }
      below={presence && <div className="mt-6">{presence}</div>}
      footer={
        <div className="space-y-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
          {!isLoading && (
            <p>
              {t.rich("guestNote", {
                link: (chunks) => (
                  <Link
                    href={`/auth?${new URLSearchParams({ redirect: pathname })}`}
                    className="font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}
          <Agree className="text-start text-[12.5px]" />
        </div>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void walkIn();
        }}
      >
        <NameField value={name} onChange={setTypedName} onRoll={roll} rolls={rolls} character={ready ? character : undefined} />

        {/* Invisible unless it needs a click; it runs from the start, while the door is looked at. */}
        <Turnstile controller={turnstile} action="guest" waitFor={isLoading} className="flex justify-center" />

        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}

        <ActionButton type="submit" disabled={!trimmed || isLoading} busy={busy} busyLabel={t("openingDoor")} className={`mt-4 ${doorButtonClass}`} shine>
          {t("walkIn")}
        </ActionButton>
      </form>
    </EntryShell>
  );
}
