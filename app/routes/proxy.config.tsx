import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { DEFAULT_SETTINGS, getSettings } from "../lib/settings.server";

// App Proxy endpoint: storefront GET /apps/affiliate/config -> here.
// Returns the per-shop capture config consumed by the theme app extension (Feature A).
// authenticate.public.appProxy verifies Shopify's proxy signature.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // Config rarely changes; allow a short private cache.
      "Cache-Control": "private, max-age=60",
    },
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  let shop: string | undefined;
  try {
    const { session } = await authenticate.public.appProxy(request);
    shop = session?.shop;
  } catch {
    // Invalid/missing signature — fall through to defaults below.
  }

  if (!shop) {
    return jsonResponse({
      paramName: DEFAULT_SETTINGS.affiliateParamName,
      windowDays: DEFAULT_SETTINGS.attributionWindowDays,
      fieldKey: DEFAULT_SETTINGS.easysellFieldKey,
    });
  }

  const settings = await getSettings(shop);
  return jsonResponse({
    paramName: settings.affiliateParamName,
    windowDays: settings.attributionWindowDays,
    fieldKey: settings.easysellFieldKey,
  });
};
