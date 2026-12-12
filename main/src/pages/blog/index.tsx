import type { GetStaticPropsContext } from 'next';
import { getPublicPageMessages } from '../../application/i18n/i18n.loader';
import { PUBLIC_PAGE_MESSAGES } from '../../application/i18n/page-messages.config';
import {
  getAllPosts,
  getLocalesWithPosts,
} from '../../application/blog/blog.utils';
import type { LocaleType } from '@kernel/domain/i18n/i18n.config';
import { isBlogEnabledServerSide } from '../../application/feature-flags/server-feature-flags';
import { FeatureFlagGate } from '../../application/feature-flags/FeatureFlagGate.controller';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { resolveMsgKey } from '../../application/i18n/resolve-msg-key';
import { SEO_CONFIG, getLocaleBcp47 } from '@kernel/policies/seo.policy';
import { blogIndexUrl, blogPostUrl } from '../../application/blog/blog.urls';
import { PublicSeoHeadComposition } from '../../UI/components/PublicSeoHead/PublicSeoHead.composition';
import {
  JsonLdComposition,
  ORGANIZATION_JSONLD,
  WEBSITE_JSONLD,
} from '../../UI/components/JsonLd';
import {
  BlogListPageComposition,
  type BlogListPageProps,
} from '../../UI/features/blog/BlogListPage.composition';

type BlogIndexProps = BlogListPageProps & {
  seoTitle: string;
  seoDescription: string;
  locale: string;
  /** Languages with at least one post — the only valid hreflang targets. */
  availableLocales: LocaleType[];
  /** BLOG_ENABLED as getStaticProps read it; FeatureFlagGate decides with the live flag. */
  blogEnabled: boolean;
};

export default function BlogIndex({
  seoTitle,
  seoDescription,
  locale,
  availableLocales,
  blogEnabled,
  ...listProps
}: BlogIndexProps) {
  const blogJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: 'Blog Nailfolio',
    description: seoDescription,
    url: blogIndexUrl(locale),
    inLanguage: getLocaleBcp47(locale),
    publisher: { '@id': `${SEO_CONFIG.domain}/#organization` },
    blogPost: listProps.posts.slice(0, 10).map(p => ({
      '@type': 'BlogPosting',
      headline: p.title,
      description: p.description,
      datePublished: p.date,
      url: blogPostUrl(p.locale, p.slug),
      // Organization, nie Person — patrz blog/[slug].tsx.
      author: { '@type': 'Organization', name: p.author },
    })),
  };

  return (
    <FeatureFlagGate
      flag={FEATURE_FLAG_KEYS.BLOG_ENABLED}
      serverEnabled={blogEnabled}
      offRedirectTo={ROUTES_FRONT.HOME}>
      <>
        <PublicSeoHeadComposition
          title={seoTitle}
          description={seoDescription}
          path='/blog'
          availableLocales={availableLocales}
          // Empty in this language (posts are Polish-only today): the page stays
          // reachable from the EN/DE footer and says „coming soon", but it is not
          // content worth indexing.
          noindex={listProps.posts.length === 0}
          rssFeed
        />
        <JsonLdComposition
          data={[WEBSITE_JSONLD, ORGANIZATION_JSONLD, blogJsonLd]}
          id='blog'
        />
        <BlogListPageComposition {...listProps} />
      </>
    </FeatureFlagGate>
  );
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  // BLOG_ENABLED only seeds the first render; FeatureFlagGate decides with the live flag, never
  // notFound (DECISION in FeatureFlagGate.controller.tsx).
  const blogEnabled = await isBlogEnabledServerSide();

  const resolvedLocale = locale ?? 'pl';
  const { messages, buildMessages } = await getPublicPageMessages(
    resolvedLocale,
    PUBLIC_PAGE_MESSAGES['/blog']
  );
  const posts = getAllPosts(resolvedLocale);

  return {
    props: {
      messages,
      blogEnabled,
      posts,
      locale: resolvedLocale,
      availableLocales: getLocalesWithPosts(),
      seoTitle: resolveMsgKey(buildMessages, 'seo.blog.title'),
      seoDescription: resolveMsgKey(buildMessages, 'seo.blog.description'),
    },
    revalidate: 300,
  };
}
