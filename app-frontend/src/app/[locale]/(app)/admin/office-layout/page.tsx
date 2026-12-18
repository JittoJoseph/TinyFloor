"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { api, type AdminOfficeDetail } from "web-shared/lib/api";
import { useRouter } from "@/lib/i18n/navigation";
import { EditorHostProvider, type EditorHost } from "@/components/editor/host";
import { adminPath } from "../views";

const OfficeEditor = dynamic(() => import("@/components/editor/OfficeEditor").then((module) => module.OfficeEditor), { ssr: false });

/**
 * Any office's layout, arranged by the team from the admin panel, as one of
 * its admins would: published, it changes for everyone there at once, the
 * same as theirs. The API answers only the team.
 */
export default function StaffLayoutPage() {
  return (
    <Suspense fallback={null}>
      <StaffLayout />
    </Suspense>
  );
}

function StaffLayout() {
  const router = useRouter();
  const officeId = useSearchParams().get("office") ?? "";
  const [detail, setDetail] = useState<AdminOfficeDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!officeId) return setFailed(true);
    let live = true;
    api.adminOffice(officeId).then(
      (found) => live && setDetail(found),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [officeId]);

  const back = useCallback(() => router.push(adminPath("offices", officeId)), [router, officeId]);
  const host = useMemo<EditorHost | null>(
    () =>
      detail && {
        officeId,
        officeName: detail.office.name,
        people: detail.members.length,
        canEdit: true,
        staff: true,
        back,
      },
    [detail, officeId, back],
  );

  if (failed) return <p className="p-8 text-[14px] text-muted-foreground">Nothing here.</p>;
  if (!host) return null;
  return (
    <EditorHostProvider value={host}>
      <OfficeEditor />
    </EditorHostProvider>
  );
}
