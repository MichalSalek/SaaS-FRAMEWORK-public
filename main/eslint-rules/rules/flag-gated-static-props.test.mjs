// @vitest-environment node
import guard from './flag-gated-static-props.mjs';
import { createRuleTester } from '../rule-tester.mjs';

const tester = createRuleTester();
const IMPORT = `import { getFeatureFlagServerSide, isBlogEnabledServerSide } from '../../application/feature-flags/server-feature-flags';\n`;

tester.run('nf/flag-gated-static-props', guard.rule, {
  valid: [
    {
      // An early return for missing data after the flag read is not tied to the flag.
      code: `${IMPORT}export const getStaticProps = async ({ params }) => {
  const blogEnabled = await isBlogEnabledServerSide();
  const post = params ? getPostBySlug(params.slug) : null;
  return post ? { props: { post, blogEnabled } } : { notFound: true };
};`,
      filename: 'src/pages/blog/[slug].tsx',
    },
    {
      // The flag is passed as a prop; the page decides with FeatureFlagGate.
      code: `${IMPORT}export async function getStaticProps() {
  const enabled = await getFeatureFlagServerSide('booking_enabled');
  return { props: { enabled }, revalidate: 300 };
}`,
      filename: 'src/pages/app/appointments/index.tsx',
    },
    {
      // A notFound for missing data is not tied to a flag.
      code: `${IMPORT}export async function getStaticProps({ params }) {
  const blogEnabled = await isBlogEnabledServerSide();
  const post = getPostBySlug(params.slug);
  if (!post) {
    return { notFound: true };
  }
  return { props: { post, blogEnabled }, revalidate: 300 };
}`,
      filename: 'src/pages/blog/[slug].tsx',
    },
    {
      // Request-time routes read the flag per request; the rule covers getStaticProps only.
      code: `${IMPORT}export async function getServerSideProps() {
  const enabled = await getFeatureFlagServerSide('explore_enabled');
  if (!enabled) {
    return { notFound: true };
  }
  return { props: {} };
}`,
      filename: 'src/pages/app/style/[id].tsx',
    },
  ],
  invalid: [
    {
      code: `${IMPORT}export async function getStaticProps() {
  const on = await isBlogEnabledServerSide();
  return on ? { props: {} } : { notFound: true, revalidate: 300 };
}`,
      filename: 'src/pages/blog/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
    {
      code: `${IMPORT}export const getStaticProps = async () =>
  (await isBlogEnabledServerSide()) ? { props: {} } : { notFound: true };`,
      filename: 'src/pages/blog/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
    {
      code: `${IMPORT}export async function getStaticProps() {
  const [on, messages] = await Promise.all([isBlogEnabledServerSide(), load()]);
  const enabled = on;
  if (enabled) {
    return { props: { messages } };
  }
  return { notFound: true };
}`,
      filename: 'src/pages/blog/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
    {
      code: `import * as ff from '../../application/feature-flags/server-feature-flags';
export const getStaticProps = withMessages(async () => {
  let on;
  on = await ff.isBlogEnabledServerSide();
  if (!on) {
    return { notFound: true };
  }
  return { props: {} };
});`,
      filename: 'src/pages/blog/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
    {
      code: `${IMPORT}export async function getStaticProps() {
  const blogEnabled = await isBlogEnabledServerSide();
  if (!blogEnabled) {
    return { notFound: true, revalidate: 300 };
  }
  return { props: {} };
}`,
      filename: 'src/pages/blog/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
    {
      code: `${IMPORT}export const getStaticProps = async () => {
  if (!(await getFeatureFlagServerSide('booking_enabled'))) {
    return { redirect: { destination: '/app', permanent: false } };
  }
  return { props: {} };
};`,
      filename: 'src/pages/app/appointments/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'redirect' } }],
    },
    {
      code: `${IMPORT}export async function getStaticProps() {
  const on = await getFeatureFlagServerSide('salon_staff_enabled');
  if (on) {
    return { props: {} };
  } else {
    return { notFound: true };
  }
}`,
      filename: 'src/pages/app/salon/staff/index.tsx',
      errors: [{ messageId: 'flagGate', data: { key: 'notFound' } }],
    },
  ],
});
