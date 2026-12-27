import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { pageMetadata } from "web-shared/lib/seo";
import { POSTS, postBySlug, postPath } from "@/lib/blog";
import { blogUi, postCopy } from "@/lib/blog-copy";
import { BlogPostPage } from "@/components/blog/BlogPost";

type Props = { params: Promise<{ locale: string; slug: string }> };

export const dynamicParams = false;

/** Each post in the languages it's written in, the only ones built. */
export async function generateStaticParams({ params }: { params: { locale: string } }) {
  return POSTS.filter((post) => post.locales.includes(params.locale as Locale)).map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const post = postBySlug(slug);
  if (!post || !post.locales.includes(locale as Locale)) return {};
  const { meta, coverAlt } = await postCopy(locale, post.slug);
  const metadata = pageMetadata({ locale, path: postPath(post), title: meta.title, description: meta.description, locales: post.locales, imageAlt: coverAlt });
  return {
    ...metadata,
    openGraph: {
      ...metadata.openGraph,
      type: "article",
      publishedTime: post.published,
      modifiedTime: post.updated,
    },
  };
}

export default async function Page({ params }: Props) {
  const { locale, slug } = await params;
  const post = postBySlug(slug);
  // A post not written in this language (the middleware turns these away first).
  if (!post || !post.locales.includes(locale as Locale)) notFound();
  setRequestLocale(locale as Locale);
  const [copy, ui] = await Promise.all([postCopy(locale, post.slug), blogUi(locale)]);
  return <BlogPostPage post={post} copy={copy} ui={ui} locale={locale} />;
}
