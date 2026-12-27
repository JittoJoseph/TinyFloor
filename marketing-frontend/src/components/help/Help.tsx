import { CreditCard, DoorOpen, Headphones, ShieldCheck, ArrowRight } from "web-shared/components/ui/icons";
import { SUPPORT_EMAIL } from "web-shared/lib/site";
import { HELP_PATH, HELP_TOPIC_ORDER, HELP_UPDATED, helpPath, type HelpArticle, type HelpCopy, type HelpTopic } from "@/lib/help";
import type { translatedPage } from "@/lib/translatedPage";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { Linked } from "@/components/legal/Linked";
import { MarketingShell } from "@/components/home/Blocks";
import styles from "./help.module.css";

const icons = { plans: CreditCard, start: DoorOpen, calls: Headphones, privacy: ShieldCheck };

type Page = Awaited<ReturnType<typeof translatedPage>>;
type HelpProps = { copy: HelpCopy; articles: HelpArticle[]; page: Page };

function Updated({ page }: { page: Page }) {
  return (
    <time dateTime={HELP_UPDATED} className={styles.updated}>
      {page.updatedLine ?? `Last updated ${page.updated}`}
    </time>
  );
}

// The address is part of the localized copy. Link it in place, including in RTL text.
function HelpText({ text }: { text: string }) {
  return text.split(SUPPORT_EMAIL).map((part, i) => (
    <span key={i}>
      {i > 0 && (
        <a dir="ltr" href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
      )}
      <Linked text={part} />
    </span>
  ));
}

function QuestionsList({ articles }: { articles: HelpArticle[] }) {
  return (
    <ul className={styles.questions}>
      {articles.map((item) => (
        <li key={item.slug}>
          <Link href={helpPath(item)}>
            {item.q}
            <ArrowRight aria-hidden className="size-4 shrink-0 rtl:rotate-180" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TopicLink({ topic, copy }: { topic: HelpTopic; copy: HelpCopy }) {
  const Icon = icons[topic];
  return (
    <a href={`#${topic}`} data-topic={topic}>
      <span>
        <Icon aria-hidden className="size-5" />
      </span>
      {copy.topics[topic]}
    </a>
  );
}

export function HelpDirectory({ copy, articles, page }: HelpProps) {
  return (
    <MarketingShell path={HELP_PATH}>
      <div lang={page.language} dir={page.dir} className={styles.shell}>
        <header className={styles.intro}>
          {page.note && <p>{page.note}</p>}
          <h1>{copy.title}</h1>
          <p className={styles.prose}>
            <HelpText text={copy.intro} />
          </p>
        </header>
        <nav className={styles.jumps} aria-label={copy.all}>
          {HELP_TOPIC_ORDER.map((key) => (
            <TopicLink key={key} topic={key} copy={copy} />
          ))}
        </nav>
        <div className={styles.topics}>
          {HELP_TOPIC_ORDER.map((key) => (
            <section key={key} id={key}>
              <h2 className={styles.topic}>{copy.topics[key]}</h2>
              <QuestionsList articles={articles.filter((article) => article.topic === key)} />
            </section>
          ))}
        </div>
        <Updated page={page} />
      </div>
    </MarketingShell>
  );
}

export function HelpAnswer({ copy, articles, page, article }: HelpProps & { article: HelpArticle }) {
  const related = article.related.map((slug) => articles.find((item) => item.slug === slug)).filter((item) => !!item);
  const hasDetails = article.paragraphs?.length || article.items?.length;

  return (
    <MarketingShell path={helpPath(article)}>
      <div lang={page.language} dir={page.dir} className={styles.shell}>
        <nav aria-label={copy.title} className={styles.trail}>
          <Link href="/">TinyFloor</Link>
          <span aria-hidden>/</span>
          <Link href={HELP_PATH}>{copy.title}</Link>
          <span aria-hidden>/</span>
          <Link href={`${HELP_PATH}#${article.topic}`}>{copy.topics[article.topic]}</Link>
        </nav>
        <div className={styles.columns}>
          <article>
            {page.note && <p>{page.note}</p>}
            <h1>{article.q}</h1>
            <div className={styles.prose}>
              <p className={styles.answer}>
                <HelpText text={article.answer} />
              </p>
              {!!hasDetails && (
                <section id="details">
                  <h2>{copy.details}</h2>
                  {article.paragraphs?.map((p) => (
                    <p key={p}>
                      <HelpText text={p} />
                    </p>
                  ))}
                  {!!article.items?.length && (
                    <ul>
                      {article.items.map((item) => (
                        <li key={item}>
                          <HelpText text={item} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
            <Updated page={page} />
          </article>
          <aside id="related" className={styles.related}>
            <h2>{copy.related}</h2>
            <QuestionsList articles={related} />
            <Link className={styles.all} href={HELP_PATH}>
              {copy.all}
              <ArrowRight aria-hidden className="size-4 rtl:rotate-180" />
            </Link>
            <a href={`mailto:${SUPPORT_EMAIL}`} dir="ltr" className={styles.support}>
              {SUPPORT_EMAIL}
            </a>
          </aside>
        </div>
      </div>
    </MarketingShell>
  );
}
