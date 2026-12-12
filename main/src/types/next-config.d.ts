// next.config.mjs is plain JS. go-redirect.test.ts reads its redirects() to test the `/go/` rule, so
// the module needs this narrow declaration (only what the test touches).
declare module '*/next.config.mjs' {
  const nextConfig: { redirects: () => Promise<unknown[]> };
  export default nextConfig;
}
