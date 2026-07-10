import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getPlatformClient,
  PlatformApiError,
} from "../lib/platform/client.server";
import type { PlatformProduct } from "../lib/platform/types";
import {
  getPrimaryLocationId,
  syncProduct,
} from "../lib/shopify/product-sync.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  let products: PlatformProduct[] = [];
  let platformError: string | null = null;
  try {
    const client = await getPlatformClient(shop);
    const result = await client.listProducts();
    products = result.products;
  } catch (error) {
    platformError =
      error instanceof PlatformApiError
        ? error.message
        : "Could not load the Platform catalog.";
  }

  const mappings = await prisma.productMapping.findMany({
    where: { shop },
    select: { platformProductId: true },
  });

  return {
    products,
    platformError,
    mappedIds: mappings.map((m) => m.platformProductId),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const formData = await request.formData();
  const ids = formData.getAll("productId").map(String);
  if (ids.length === 0) {
    return { ok: false, error: "No products selected.", syncedIds: [] };
  }

  let client;
  try {
    client = await getPlatformClient(shop);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof PlatformApiError
          ? error.message
          : "Platform API is not configured.",
      syncedIds: [],
    };
  }

  const { products } = await client.listProducts();
  const selected = products.filter((p) => ids.includes(p.id));

  const syncedIds: string[] = [];
  const errors: string[] = [];
  try {
    const locationId = await getPrimaryLocationId(admin);
    for (const product of selected) {
      try {
        await syncProduct(admin, shop, product, locationId);
        syncedIds.push(product.id);
      } catch (error) {
        errors.push(
          `${product.name}: ${error instanceof Error ? error.message : "sync failed"}`,
        );
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "sync failed");
  }

  return {
    ok: errors.length === 0,
    error: errors.length ? errors.join(" • ") : null,
    syncedIds,
  };
};

function formatPrice(dzd: number): string {
  return `${dzd.toLocaleString("en-US")} DZD`;
}

export default function ProductsPage() {
  const { products, platformError, mappedIds } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const mapped = useMemo(() => new Set(mappedIds), [mappedIds]);
  const isSubmitting = fetcher.state !== "idle";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? "").toLowerCase().includes(q) ||
        (p.category ?? "").toLowerCase().includes(q),
    );
  }, [products, query]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.syncedIds.length) {
        shopify.toast.show(
          `Synced ${fetcher.data.syncedIds.length} product(s) to Shopify`,
        );
        setSelected(new Set());
      }
      if (fetcher.data.error) {
        shopify.toast.show(fetcher.data.error, { isError: true });
      }
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const syncOne = (id: string) => {
    const fd = new FormData();
    fd.append("productId", id);
    fetcher.submit(fd, { method: "POST" });
  };

  const syncSelected = () => {
    if (selected.size === 0) return;
    const fd = new FormData();
    selected.forEach((id) => fd.append("productId", id));
    fetcher.submit(fd, { method: "POST" });
  };

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <s-page heading="Products">
      <s-button
        slot="primary-action"
        onClick={syncSelected}
        {...(selected.size === 0 || isSubmitting ? { disabled: true } : {})}
      >
        {`Add selected${selected.size ? ` (${selected.size})` : ""}`}
      </s-button>

      {platformError && (
        <s-banner tone="critical" heading="Platform catalog unavailable">
          <s-paragraph>{platformError}</s-paragraph>
          <s-paragraph>
            Add or fix your Platform API key on the{" "}
            <s-link href="/app/settings">Settings</s-link> page.
          </s-paragraph>
        </s-banner>
      )}

      <s-section heading="Platform catalog">
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Search"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search by name, SKU, or category"
            value={query}
            onInput={(e) =>
              setQuery((e.target as HTMLInputElement).value)
            }
          />
          <s-text tone="neutral">{`${filtered.length} product(s)`}</s-text>

          {filtered.length === 0 && !platformError && (
            <s-paragraph>No products found.</s-paragraph>
          )}

          {filtered.map((product) => {
            const isMapped = mapped.has(product.id);
            return (
              <s-box
                key={product.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="inline" gap="base" alignItems="center">
                  <input
                    type="checkbox"
                    checked={selected.has(product.id)}
                    onChange={() => toggle(product.id)}
                    aria-label={`Select ${product.name}`}
                  />
                  {product.thumbnail_url ? (
                    <img
                      src={product.thumbnail_url}
                      alt={product.name}
                      width={56}
                      height={56}
                      style={{
                        objectFit: "cover",
                        borderRadius: 8,
                        flex: "0 0 auto",
                      }}
                    />
                  ) : null}
                  <s-stack direction="block" gap="none">
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-text type="strong">{product.name}</s-text>
                      {isMapped && <s-badge tone="success">Synced</s-badge>}
                      {product.stock_qty <= 0 && (
                        <s-badge tone="warning">Out of stock</s-badge>
                      )}
                    </s-stack>
                    <s-text tone="neutral">
                      {formatPrice(product.merchant_price_dzd)}
                      {" · "}
                      {`Stock: ${product.stock_qty}`}
                      {product.sku ? ` · SKU: ${product.sku}` : ""}
                      {product.category ? ` · ${product.category}` : ""}
                    </s-text>
                  </s-stack>
                  <s-button
                    slot="end"
                    variant="secondary"
                    onClick={() => syncOne(product.id)}
                    {...(isSubmitting ? { loading: true } : {})}
                  >
                    {isMapped ? "Update" : "Add"}
                  </s-button>
                </s-stack>
              </s-box>
            );
          })}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="About product sync">
        <s-paragraph>
          Products are pulled from your Platform catalog and created in Shopify
          with title, images, price (DZD), inventory, and SKU.
        </s-paragraph>
        <s-paragraph>
          Re-adding an already-synced product updates it instead of creating a
          duplicate.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
