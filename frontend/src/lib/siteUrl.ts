function resolveSiteUrl(): URL {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      return new URL(configured);
    } catch {
      // Ignore invalid URL and fall back to local development default.
    }
  }
  const vercelProduction = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProduction) {
    return new URL(`https://${vercelProduction}`);
  }

  const vercelPreview = process.env.VERCEL_URL?.trim();
  if (vercelPreview) {
    return new URL(`https://${vercelPreview}`);
  }

  return new URL("http://localhost:3000");
}

export const SITE_URL = resolveSiteUrl();
