"use client";

import { useEffect, useState } from "react";
import { track } from "web-shared/lib/analytics";
import { useTranslations } from "next-intl";
import { useAuth } from "@/contexts/AuthContext";
import { anyCharacter, character as cleanCharacter, saveIdentity } from "@/lib/identity";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { ActionButton } from "@/components/ui/Action";
import { EntryHeader, EntryShell, doorButtonClass } from "./EntryShell";
import { StepError } from "./DoorSteps";
import { NameField } from "./NameField";
import { DoorScene, LookPicker, StageCharacter } from "./DoorScene";
import { warmFloor } from "@/lib/floorWarmup";

/**
 * A new account's first door (docs/product.md): who they'll be on the floor and
 * the name people will see, together. Someone who signed up with Google finds
 * their Google name filled in and presses the button (or changes it); someone
 * who used an email types it. A character is already picked, at random, with
 * the rest in a row under it.
 */
export function Introduce({ backHref = "/" }: { backHref?: string }) {
  const t = useTranslations("entry");
  const { user, updateProfile } = useAuth();
  const explain = useErrorMessage();
  const [name, setName] = useState<string | null>(null);
  const [character, setCharacter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [anyone] = useState(anyCharacter);

  // A new account at its first door: the funnel from signing up to the floor (docs/analytics.md).
  const here = !!user;
  useEffect(() => {
    if (here) track("door_viewed", { door: "introduce" });
  }, [here]);
  // An office's floor comes next: its code and files load while they say who they are.
  useEffect(warmFloor, []);

  if (!user) return null;

  // Google gave us their name, so it's there to confirm; an email sign-up only
  // gave an address, so they type it (what we guessed from it isn't a name).
  const suggested = user.google ? user.displayName : "";
  const typed = (name ?? suggested).trim();
  const picked = cleanCharacter(character ?? anyone);

  const finish = async () => {
    if (!typed || busy) return;
    setBusy(true);
    setError("");
    try {
      await updateProfile({ displayName: typed, character: picked, introduced: true });
      saveIdentity({ name: typed, character: picked });
      // A new account's first door: who gets past it to their office (docs/analytics.md).
      track("profile_introduced", { character: character === null ? "offered" : "chosen" });
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };

  return (
    <EntryShell
      backHref={backHref}
      header={<EntryHeader title={t("introTitle")} subtitle={t("introBody")} />}
      scene={
        <DoorScene below={<LookPicker value={picked} onChange={setCharacter} />}>
          <StageCharacter character={picked} />
        </DoorScene>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!typed) return;
          track("door_name_entered", { door: "introduce", name: name === null && suggested ? "suggested" : "typed" });
          void finish();
        }}
      >
        <NameField value={name ?? suggested} onChange={setName} autoFocus={!suggested} character={picked} />
        {error && <StepError>{error}</StepError>}
        <ActionButton type="submit" disabled={!typed} busy={busy} busyLabel={t("openingDoor")} className={`mt-4 ${doorButtonClass}`} shine>
          {t("thatsMe")}
        </ActionButton>
      </form>
    </EntryShell>
  );
}
