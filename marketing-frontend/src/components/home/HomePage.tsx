import { Closing, MarketingShell, Questions } from "./Blocks";
import { HomeHero } from "./HomeHero";
import { LatestPosts } from "@/components/blog/FromTheBlog";
import { ChatSection, Countries, Extras, MeetSection, OpenSection, PresenceSection, PriceSection } from "./HomeSections";

/**
 * The home page: the name, what it is and the app running, then where the
 * teams on it work, the floor's parts as the app draws them, the plans, the
 * open code, the questions, the newest posts where the language has a blog,
 * and the last ask.
 */
export function HomePage({ faqs }: { faqs: Array<{ q: string; a: string }> }) {
  return (
    <MarketingShell oneTap>
      <HomeHero />
      <Countries />
      <PresenceSection />
      <MeetSection />
      <ChatSection />
      <Extras />
      <PriceSection />
      <OpenSection />
      <Questions items={faqs} />
      <LatestPosts />
      <Closing />
    </MarketingShell>
  );
}
