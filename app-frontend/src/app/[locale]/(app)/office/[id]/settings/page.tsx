"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useRouter } from "@/lib/i18n/navigation";
import { officePath } from "@/lib/links";
import { isSettingsSection, settingsDialog } from "@/lib/settingsDialog";

/** An old link to settings (…/settings#plan): the office, with settings open over it at that section. */
export default function SettingsPage() {
  // From the address, as the shell reads it: the page is built once for every office (office `_`).
  const id = decodeURIComponent(usePathname().match(/\/office\/([^/]+)/)?.[1] ?? "");
  const router = useRouter();
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    settingsDialog.open(isSettingsSection(hash) ? hash : null, "link");
    router.replace(officePath(id));
  }, [id, router]);
  return null;
}
