import type { ComponentProps } from "react";
import { Link } from "@/lib/i18n/navigation";

/** A link on the site's own pages: a plain one (lib/i18n/navigation), which nothing fetches ahead of a click. */
export function SiteLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} />;
}
