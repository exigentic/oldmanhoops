import { env } from "@/lib/env";

// Canonical site origin for absolute URLs (e.g., generateMetadata social cards).
// Returns null if no origin can be resolved. Callers that can degrade (social
// cards) handle null; callers that must not (email links) use requireSiteOrigin.
export function getSiteOrigin(): string | null {
  if (env.NEXT_PUBLIC_SITE_URL) {
    return env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "");
  }
  // VERCEL_URL is read live from process.env rather than the validated `env`
  // object because it's deploy-time-injected by Vercel and absent locally.
  const vercelUrl = process.env.VERCEL_URL?.replace(/^https?:\/\//i, "");
  if (vercelUrl) {
    return `https://${vercelUrl.replace(/\/+$/, "")}`;
  }
  return null;
}

// Strict variant for links that leave the app (reminder emails). In production
// a missing NEXT_PUBLIC_SITE_URL is an error rather than silently falling back
// to the per-deployment VERCEL_URL, which would send players to a deployment
// URL instead of the canonical domain.
export function requireSiteOrigin(): string {
  if (env.NEXT_PUBLIC_SITE_URL) {
    return env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "");
  }
  if (process.env.VERCEL_ENV === "production") {
    throw new Error("NEXT_PUBLIC_SITE_URL must be set in production");
  }
  const origin = getSiteOrigin();
  if (!origin) {
    throw new Error("No site origin: set NEXT_PUBLIC_SITE_URL (or VERCEL_URL)");
  }
  return origin;
}
