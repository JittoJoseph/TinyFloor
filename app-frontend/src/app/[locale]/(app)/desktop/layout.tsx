import { localizedMetadata } from 'web-shared/lib/seo';

/** The pages between the desktop app and the browser while signing in (docs/desktop.md): never indexed. */
export const generateMetadata = localizedMetadata({
  path: '/desktop/sign-in',
  title: 'authTitle',
  description: 'authDescription',
  noindex: true,
});

export default function DesktopLayout({ children }: { children: React.ReactNode }) {
  return children;
}
