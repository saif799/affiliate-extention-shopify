import { createHmac } from "node:crypto";

// Forwards each attributed COD order to the owner's external service (the
// Platform). The destination URL is provided via env (ATTRIBUTION_FORWARD_URL)
// and, when ATTRIBUTION_FORWARD_SECRET is set, the request body is signed with
// HMAC-SHA256 so the receiver can verify authenticity.
//
// Best-effort and non-blocking: call this WITHOUT awaiting from the webhook so
// Shopify still gets a fast 200. It never throws. The data shape this emits is
// documented in docs/order-forwarding.md.

type NoteAttribute = { name?: string; value?: string };

export type ForwardOrderPayload = {
  event: "order.attributed";
  sentAt: string;
  shop: string;
  affiliateId: string;
  order: {
    id: string;
    gid: string | null;
    number: number | null;
    name: string | null;
    createdAt: string | null;
    currency: string | null;
    totalPrice: string | null;
    subtotalPrice: string | null;
    totalTax: string | null;
    totalDiscounts: string | null;
    totalShipping: string | null;
    financialStatus: string | null;
    note: string | null;
    noteAttributes: { name: string; value: string }[];
    lineItems: {
      title: string | null;
      variantTitle: string | null;
      sku: string | null;
      quantity: number;
      price: string | null;
      productId: string | null;
      variantId: string | null;
    }[];
    customer: {
      firstName: string | null;
      lastName: string | null;
      email: string | null;
      phone: string | null;
    };
    shippingAddress: {
      name: string | null;
      phone: string | null;
      address1: string | null;
      address2: string | null;
      city: string | null;
      province: string | null;
      country: string | null;
      countryCode: string | null;
      zip: string | null;
    } | null;
  };
};

function str(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (v == null) return null;
  return String(v);
}

function numOrNull(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) {
    return Number(v);
  }
  return null;
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

/** Shopify money sets look like { shop_money: { amount, currency_code } }. */
function nestedAmount(v: unknown): string | null {
  const set = asObject(v);
  const shopMoney = asObject(set?.shop_money);
  return str(shopMoney?.amount);
}

/** Build the outbound payload from a raw orders/create webhook order. */
export function buildOrderForwardPayload(
  shop: string,
  affiliateId: string,
  order: Record<string, unknown>,
): ForwardOrderPayload {
  const rawItems = Array.isArray(order.line_items)
    ? (order.line_items as Record<string, unknown>[])
    : [];
  const rawNotes = Array.isArray(order.note_attributes)
    ? (order.note_attributes as NoteAttribute[])
    : [];
  const customer = asObject(order.customer) ?? {};
  const shipping = asObject(order.shipping_address);

  return {
    event: "order.attributed",
    sentAt: new Date().toISOString(),
    shop,
    affiliateId,
    order: {
      id: str(order.id) ?? "",
      gid: str(order.admin_graphql_api_id),
      number: numOrNull(order.order_number),
      name: str(order.name),
      createdAt: str(order.created_at),
      currency: str(order.currency),
      totalPrice: str(order.total_price),
      subtotalPrice: str(order.subtotal_price),
      totalTax: str(order.total_tax),
      totalDiscounts: str(order.total_discounts),
      totalShipping: nestedAmount(order.total_shipping_price_set),
      financialStatus: str(order.financial_status),
      note: str(order.note),
      noteAttributes: rawNotes.map((a) => ({
        name: str(a?.name) ?? "",
        value: str(a?.value) ?? "",
      })),
      lineItems: rawItems.map((li) => ({
        title: str(li.title),
        variantTitle: str(li.variant_title),
        sku: str(li.sku),
        quantity: numOrNull(li.quantity) ?? 0,
        price: str(li.price),
        productId: str(li.product_id),
        variantId: str(li.variant_id),
      })),
      customer: {
        firstName: str(customer.first_name),
        lastName: str(customer.last_name),
        email: str(customer.email) ?? str(order.email),
        phone: str(customer.phone) ?? str(order.phone),
      },
      shippingAddress: shipping
        ? {
            name: str(shipping.name),
            phone: str(shipping.phone),
            address1: str(shipping.address1),
            address2: str(shipping.address2),
            city: str(shipping.city),
            province: str(shipping.province),
            country: str(shipping.country),
            countryCode: str(shipping.country_code),
            zip: str(shipping.zip),
          }
        : null,
    },
  };
}

/**
 * POST the attributed order to the external service. Best-effort: one retry,
 * bounded timeout, never throws. Does nothing if ATTRIBUTION_FORWARD_URL is unset.
 */
export async function forwardAttributedOrder(args: {
  shop: string;
  affiliateId: string;
  order: Record<string, unknown>;
}): Promise<void> {
  const url = process.env.ATTRIBUTION_FORWARD_URL;
  if (!url) return; // not configured yet

  try {
    const payload = buildOrderForwardPayload(
      args.shop,
      args.affiliateId,
      args.order,
    );
    const body = JSON.stringify(payload);

    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
    };
    const secret = process.env.ATTRIBUTION_FORWARD_SECRET;
    if (secret) {
      headers["X-Affiliate-Hmac-Sha256"] = createHmac("sha256", secret)
        .update(body, "utf8")
        .digest("base64");
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(url, {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) return;
        console.error(
          `[forward] ${args.shop} order ${payload.order.id}: service responded ${res.status}`,
        );
      } catch (error) {
        console.error(
          `[forward] ${args.shop} order ${payload.order.id}: attempt ${attempt} failed:`,
          error,
        );
      }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 500));
    }
  } catch (error) {
    console.error(`[forward] ${args.shop}: could not forward order:`, error);
  }
}
