"use client";

import dynamic from "next/dynamic";

// The editor and the floor generator it works with load only here, never with the office itself.
const OfficeEditor = dynamic(() => import("@/components/editor/OfficeEditor").then((module) => module.OfficeEditorInOffice), { ssr: false });

/** The office's layout, to arrange (admins): over the office, which carries on underneath. */
export default function EditPage() {
  return <OfficeEditor />;
}
