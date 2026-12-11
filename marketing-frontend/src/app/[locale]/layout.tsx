import { SITE_URL } from "web-shared/lib/site";
import LocaleLayout, { localeMetadata } from "web-shared/shell/locale-layout";
import { LaunchPill } from "web-shared/components/LaunchPill";

// The marketing site's document; both sites share it (web-shared/src/shell), each at its own address.
export { generateStaticParams } from "web-shared/shell/locale-layout";
export const generateMetadata = localeMetadata(SITE_URL);

export default function Layout(props: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  return <LocaleLayout {...props} extra={<LaunchPill place="site" className="fixed bottom-4 end-4 z-40" />} />;
}
