"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { useRouter } from "@/lib/i18n/navigation";
import { officePath } from "@/lib/links";
import { isSettingsSection, settingsDialog } from "@/lib/settingsDialog";

/** An old link to settings (…/settings#plan): the office, with settings open over it at that section. */
export default function SettingsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    settingsDialog.open(isSettingsSection(hash) ? hash : null, "link");
    router.replace(officePath(id));
  }, [id, router]);
  return null;
}
