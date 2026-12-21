import { localizedMetadata } from 'web-shared/lib/seo';

/** Where Claude, ChatGPT and other apps send people to bring an agent in (worker-api oauth.ts): never indexed. */
export const generateMetadata = localizedMetadata({
  path: '/connect',
  title: 'authTitle',
  description: 'authDescription',
  noindex: true,
});

export default function ConnectLayout({ children }: { children: React.ReactNode }) {
  return children;
}
