import { notFound } from "next/navigation";
import { TagLab } from "./TagLab";

export const metadata = { robots: { index: false } };

/** The real floor with made-up people walking about, for comparing name tag designs. Only in development. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TagLab />;
}
