import prisma from "../db.server";

// Reads the affiliate id off an orders/create payload and records the attribution
// (Feature B). Per CLAUDE.md §4.2 attributions are stored in the app's own DB.

/** Minimal shape of the Admin GraphQL client returned by authenticate.webhook. */
type GraphqlClient = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

type NoteAttribute = { name?: string; value?: string };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scan note_attributes for a value that carries the affiliate query param inside a
 * URL (e.g. EasySell's auto-captured `full_url` = ...?ref=AFF123). This is the
 * robust fallback when the explicit hidden field didn't make it onto the order.
 */
function extractParamFromNoteAttributes(
  noteAttrs: NoteAttribute[],
  paramName: string,
): string | null {
  const re = new RegExp(`[?&]${escapeRegExp(paramName)}=([^&#\\s]+)`);
  for (const attr of noteAttrs) {
    if (!attr?.value) continue;
    const match = String(attr.value).match(re);
    if (match?.[1]) {
      try {
        const decoded = decodeURIComponent(match[1]).trim();
        if (decoded) return decoded;
      } catch {
        const raw = match[1].trim();
        if (raw) return raw;
      }
    }
  }
  return null;
}

/**
 * Extract the affiliate id from an order payload, in order of preference:
 * 1. The explicit EasySell custom field in note_attributes (name === fieldKey).
 * 2. The affiliate URL param embedded in a URL-valued note attribute (e.g. full_url).
 * 3. Order metafields via Admin GraphQL (matched on key or namespace.key).
 */
export async function extractAffiliateId(
  payload: Record<string, unknown>,
  fieldKey: string,
  paramName: string,
  admin?: GraphqlClient | null,
): Promise<string | null> {
  const noteAttrs = Array.isArray(payload.note_attributes)
    ? (payload.note_attributes as NoteAttribute[])
    : [];

  // 1) Explicit EasySell custom field (preferred).
  for (const attr of noteAttrs) {
    if (attr && attr.name === fieldKey && attr.value) {
      const v = String(attr.value).trim();
      if (v) return v;
    }
  }

  // 2) Affiliate param inside a URL-valued note attribute (e.g. full_url).
  const fromUrl = extractParamFromNoteAttributes(noteAttrs, paramName);
  if (fromUrl) return fromUrl;

  // 3) Order metafields fallback.
  const orderGid =
    (payload.admin_graphql_api_id as string | undefined) ||
    (payload.id != null ? `gid://shopify/Order/${payload.id}` : undefined);

  if (admin && orderGid) {
    const value = await readOrderMetafield(admin, orderGid, fieldKey).catch(
      () => null,
    );
    if (value) return value;
  }

  return null;
}

async function readOrderMetafield(
  admin: GraphqlClient,
  orderGid: string,
  fieldKey: string,
): Promise<string | null> {
  const response = await admin.graphql(
    `#graphql
      query OrderMetafields($id: ID!) {
        order(id: $id) {
          metafields(first: 50) {
            edges { node { namespace key value } }
          }
        }
      }`,
    { variables: { id: orderGid } },
  );
  const body = (await response.json()) as {
    data?: {
      order?: {
        metafields?: {
          edges?: Array<{
            node?: { namespace?: string; key?: string; value?: string };
          }>;
        };
      };
    };
  };

  const edges = body.data?.order?.metafields?.edges ?? [];
  for (const edge of edges) {
    const node = edge?.node;
    if (!node?.value) continue;
    const composite = `${node.namespace}.${node.key}`;
    if (node.key === fieldKey || composite === fieldKey) {
      const v = String(node.value).trim();
      if (v) return v;
    }
  }
  return null;
}

export type RecordAttributionInput = {
  shop: string;
  shopifyOrderId: string;
  affiliateId: string;
  orderTotal?: string | null;
  currency?: string | null;
  capturedAt?: Date | null;
  rawPayloadRef?: string | null;
};

/**
 * Idempotently record an attribution (upsert on shop + shopifyOrderId), so
 * duplicate webhook deliveries don't create duplicate rows.
 */
export async function recordAttribution(input: RecordAttributionInput) {
  const attribution = await prisma.attribution.upsert({
    where: {
      shop_shopifyOrderId: {
        shop: input.shop,
        shopifyOrderId: input.shopifyOrderId,
      },
    },
    create: {
      shop: input.shop,
      shopifyOrderId: input.shopifyOrderId,
      affiliateId: input.affiliateId,
      orderTotal: input.orderTotal ?? null,
      currency: input.currency ?? null,
      capturedAt: input.capturedAt ?? null,
      rawPayloadRef: input.rawPayloadRef ?? null,
    },
    update: {
      // Webhook retries carry the same data; keep the row stable but refresh
      // the affiliate id in case of a corrected re-delivery.
      affiliateId: input.affiliateId,
      orderTotal: input.orderTotal ?? null,
      currency: input.currency ?? null,
    },
  });

  // TODO(owner): if the Platform should be notified at attribution time (vs.
  // pulling from this app's DB later), POST to the Platform API here using the
  // shop's stored key. Default per CLAUDE.md §5.4: store raw, Platform resolves.

  return attribution;
}
