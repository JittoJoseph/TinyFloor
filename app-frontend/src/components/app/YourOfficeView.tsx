"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { makeOfficeHref } from "@/lib/pendingOffice";
import { ActionButton } from "@/components/ui/Action";
import { EntryHeader, EntryShell, doorButtonClass, inputClass } from "@/components/entry/EntryShell";
import { OfficeTitle } from "@/components/entry/DoorScene";
import { cn } from "web-shared/lib/utils";
import { track } from "web-shared/lib/analytics";

/**
 * The lobby's reason to exist, on one screen: name an office and go make it.
 * Laid out like the door it leads to, so the name typed here carries straight
 * on: the office's sign on the blue half takes it as it's typed.
 */
export function YourOfficeView() {
  const t = useTranslations("lobby.yourOffice");
  const tCreate = useTranslations("create");
  const field = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const { user } = useAuth();
  const [name, setName] = useState("");
  const account = !!user && !user.guest;
  const typed = name.trim();

  const start = (event: React.FormEvent) => {
    event.preventDefault();
    // Nothing typed yet: the button points at what's missing instead of sitting greyed out.
    if (!typed) return field.current?.focus();
    track("office_create_started", { from: "demo_page", account });
    router.push(makeOfficeHref({ account, name: typed, fromDemo: true }));
  };

  return (
    <EntryShell
      inset
      scene={
        // The office's name, large, as it's typed.
        <OfficeTitle name={typed} unnamed={t("placeholderName")} />
      }
      header={<EntryHeader title={t("title")} subtitle={t("body")} />}
    >
      <form onSubmit={start}>
        <label htmlFor="office-name" className="mb-2 block text-[12.5px] font-medium text-muted-foreground">
          {tCreate("nameLabel")}
        </label>
        <input
          id="office-name"
          ref={field}
          value={name}
          maxLength={48}
          autoComplete="organization"
          onChange={(event) => setName(event.target.value)}
          placeholder={t("namePlaceholder")}
          className={cn(inputClass, "font-medium placeholder:font-normal")}
        />
        <ActionButton type="submit" className={`mt-4 ${doorButtonClass}`} shine>
          {t("create")}
        </ActionButton>
      </form>
    </EntryShell>
  );
}
