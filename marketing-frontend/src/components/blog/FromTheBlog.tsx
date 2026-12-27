import { getLocale } from "next-intl/server";
import { BLOG_LOCALES, postsIn, type BlogPost } from "@/lib/blog";
import type { Locale } from "web-shared/lib/i18n/routing";
import { blogUi, postCopy } from "@/lib/blog-copy";
import { cn } from "web-shared/lib/utils";
import { CJK_HEADLINE, COLUMN, H2 } from "@/components/home/Blocks";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { postPath } from "@/lib/blog";
import s from "../home/Daylight.module.css";
import { Cover, PostCard } from "./BlogPost";

/** The blog's posts on a page they lead to, a guide or a product page, so the link goes both ways (lib/blog). */
export async function FromTheBlog({ posts, locale }: { posts: BlogPost[]; locale: string }) {
  if (!posts.length) return null;
  const [ui, copies] = await Promise.all([blogUi(locale), Promise.all(posts.map((post) => postCopy(locale, post.slug)))]);
  return (
    <section className={cn(COLUMN, "pb-24 sm:pb-32")}>
      <h2 className={cn(H2, CJK_HEADLINE, "text-center")}>{ui.fromBlog}</h2>
      <ul className="mx-auto mt-10 grid gap-x-6 gap-y-5 sm:mt-12 md:grid-cols-3 md:gap-y-12">
        {posts.map((post, index) => (
          <li key={post.slug}>
            <PostCard post={post} copy={copies[index]} ui={ui} locale={locale} row />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The newest posts, on the home page of a language that has a blog. */
export async function LatestPosts() {
  const locale = await getLocale();
  if (!BLOG_LOCALES.includes(locale as Locale)) return null;
  const posts = postsIn(locale).slice(0, 3);
  const [ui, copies] = await Promise.all([blogUi(locale), Promise.all(posts.map((post) => postCopy(locale, post.slug)))]);
  const titles: Record<string, string> = {
    "ad-hoc-meetings": "When a quick call beats a long thread",
    "context-switching": "The cost of switching between tasks",
    "is-gather-worth-it": "Is Gather Town worth it for your team?",
  };
  return (
    <section className={cn(COLUMN, s.articles, "max-w-[1024px] pb-14 sm:pb-20")}>
      <div className="mb-10 flex flex-wrap items-center justify-between gap-5">
        <h2 className={cn(H2, "sm:text-[46px]")}>{locale === "en" ? "Working together remotely" : ui.fromBlog}</h2>
        <Link className="text-[15px] font-medium hover:underline" href="/blog">
          {ui.all} <span aria-hidden>→</span>
        </Link>
      </div>
      <ul className="grid gap-x-6 gap-y-10 md:grid-cols-3">
        {posts.map((post, i) => (
          <li key={post.slug}>
            <Link href={postPath(post)} className="group block">
              <Cover post={post} alt={copies[i].coverAlt} className="rounded-[20px]" />
              <h3 className="mt-4 [font-family:var(--tf-serif)] text-[25px] leading-[1.1] tracking-[-0.03em] text-balance">
                {(locale === "en" && titles[post.slug]) || copies[i].label}
              </h3>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
