"use client";

import { useEffect } from "react";
import { useRouter } from "@/lib/i18n/navigation";
import { lobbyPath } from "@/lib/links";
import { isSettingsSection, settingsDialog } from "@/lib/settingsDialog";

/** An old link to the lobby's settings: the lobby, with settings open over it. */
export default function SettingsPage() {
  const router = useRouter();
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    settingsDialog.open(isSettingsSection(hash) ? hash : null, "link");
    router.replace(lobbyPath);
  }, [router]);
  return null;
}
