import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings } from "../lib/settings.server";
import {
  extractAffiliateId,
  recordAttribution,
} from "../lib/attributions.server";
import { forwardAttributedOrder } from "../lib/forward.server";

// orders/create webhook (Feature B). HMAC is verified by authenticate.webhook.
// Reads the EasySell affiliate field off the order and records an attribution.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);

  try {
    const order = payload as Record<string, unknown>;
    const shopifyOrderId = order.id != null ? String(order.id) : null;
    if (!shopifyOrderId) return new Response();

    const settings = await getSettings(shop);
    const affiliateId = await extractAffiliateId(
      order,
      settings.easysellFieldKey,
      settings.affiliateParamName,
      admin,
    );

    if (!affiliateId) {
      // CLAUDE.md §B.4 default: log unattributed only.
      console.log(
        `[${topic}] ${shop} order ${shopifyOrderId}: no affiliate id (field "${settings.easysellFieldKey}", param "${settings.affiliateParamName}")`,
      );
      return new Response();
    }

    const capturedAtRaw = order.created_at;
    await recordAttribution({
      shop,
      shopifyOrderId,
      affiliateId,
      orderTotal:
        (order.total_price as string | undefined) ??
        (order.current_total_price as string | undefined) ??
        null,
      currency: (order.currency as string | undefined) ?? null,
      capturedAt:
        typeof capturedAtRaw === "string" ? new Date(capturedAtRaw) : null,
    });

    console.log(
      `[${topic}] ${shop} order ${shopifyOrderId}: attributed to ${affiliateId}`,
    );

    // Forward the order to the external service. Fire-and-forget so Shopify still
    // gets a fast 200; forwardAttributedOrder handles its own errors/retries and
    // no-ops when ATTRIBUTION_FORWARD_URL is unset.
    void forwardAttributedOrder({ shop, affiliateId, order });
  } catch (error) {
    // Never make Shopify retry on our internal errors; log and ack.
    console.error(`[${topic}] ${shop} attribution failed:`, error);
  }

  // Always 200 quickly so Shopify doesn't retry on timeout.
  return new Response();
};
