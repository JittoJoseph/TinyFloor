"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { makeOfficeHref } from "@/lib/pendingOffice";
import { ActionButton } from "@/components/ui/Action";
import { EntryCard, EntryHeader, inputClass } from "@/components/entry/EntryShell";
import { OfficeMark } from "./OfficeMark";
import { track } from "web-shared/lib/analytics";

/**
 * The lobby's reason to exist, on one screen: name an office and go make it.
 * Laid out like the door it leads to, so the name typed here carries straight
 * on: the office's mark takes its first letter as it's typed.
 */
export function YourOfficeView() {
  const t = useTranslations("lobby.yourOffice");
  const router = useRouter();
  const { user } = useAuth();
  const [name, setName] = useState("");
  const reduce = useReducedMotion();
  const account = !!user && !user.guest;
  const typed = name.trim();

  const start = (event: React.FormEvent) => {
    event.preventDefault();
    if (!typed) return;
    track("office_create_started", { from: "demo_page", account });
    router.push(makeOfficeHref({ account, name: typed, fromDemo: true }));
  };

  return (
    <div className="absolute inset-0 z-[60] overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full w-full max-w-[400px] flex-col justify-center px-5 py-12 sm:px-0">
        <EntryCard
          header={
            <EntryHeader
              mark={
                <motion.span
                  key={typed ? "named" : "unnamed"}
                  initial={reduce ? false : { scale: 0.9, opacity: 0.5 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 520, damping: 28 }}
                  className="flex"
                >
                  <OfficeMark name={typed} size={56} />
                </motion.span>
              }
              title={t("title")}
              subtitle={t("body")}
            />
          }
        >
          <form onSubmit={start}>
            <label htmlFor="office-name" className="mb-2 block text-[12.5px] font-medium text-muted-foreground">
              {t("nameLabel")}
            </label>
            <input
              id="office-name"
              value={name}
              maxLength={48}
              autoComplete="organization"
              onChange={(event) => setName(event.target.value)}
              placeholder={t("namePlaceholder")}
              className={inputClass}
            />
            <ActionButton type="submit" disabled={!typed} className="mt-5">
              {t("create")}
            </ActionButton>
          </form>
        </EntryCard>
        <p className="mt-5 text-center text-[12.5px] text-muted-foreground">{t("free")}</p>
      </div>
    </div>
  );
}
