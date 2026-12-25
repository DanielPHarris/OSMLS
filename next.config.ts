import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Photo and document uploads go through server actions; the default limit is
    // 1 MB. The real limits are enforced in src/lib (8 MB photos, 15 MB documents).
    serverActions: { bodySizeLimit: "20mb" },
  },
  // Pages whose address is itself a secret link (a shared listing, a link to set
  // a password): never stored, never indexed, and never passed on to another site.
  async headers() {
    const secret = [
      { key: "Cache-Control", value: "no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ];
    // Sent with every page and file. Where two rules name the same header for an address, the later one stands, so
    // these come first and the stricter ones for particular pages after them.
    const everywhere = [
      // A file is what its type says it is: a browser does not guess otherwise.
      { key: "X-Content-Type-Options", value: "nosniff" },
      // No other site can put these pages in a frame of its own, to trick a click out of someone signed in. The
      // second says the same to older browsers.
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
      // Another site is told where a visitor came from only as far as this site's name, never the page.
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // A window this site opens, or is opened from, cannot reach back into it.
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      // What these pages never use, they may not be made to use.
      { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=()" },
      // For an installation whose own address is HTTPS: a browser that has been here keeps to HTTPS for a year.
      ...((process.env.BETTER_AUTH_URL ?? "").startsWith("https://") ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
    ];
    return [
      { source: "/:path*", headers: everywhere },
      { source: "/set-password/:path*", headers: secret },
      { source: "/second-step/set-up/:path*", headers: secret },
      // Where a member is shown their authenticator's secret, as a key and as a code to scan: never stored.
      { source: "/account/second-step", headers: secret },
      {
        source: "/share/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
