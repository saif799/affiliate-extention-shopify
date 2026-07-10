import prisma from "../../db.server";
import type { PlatformProduct } from "../platform/types";

// Creates or updates a Shopify product from a Platform product (Feature C), and
// records the mapping so re-syncing updates instead of duplicating (CLAUDE.md §7).
//
// Single-variant only (CLAUDE.md §8). Video is skipped for v1 (TODO).

type AdminGraphql = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

export class ProductSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductSyncError";
  }
}

type UserError = { field?: string[] | null; message: string };

async function run<T>(
  admin: AdminGraphql,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const json = (await response.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) {
    throw new ProductSyncError(json.errors.map((e) => e.message).join("; "));
  }
  if (!json.data) throw new ProductSyncError("Empty response from Shopify.");
  return json.data;
}

function throwOnUserErrors(errors: UserError[] | undefined, context: string) {
  if (errors && errors.length) {
    throw new ProductSyncError(
      `${context}: ${errors.map((e) => e.message).join("; ")}`,
    );
  }
}

/** Build de-duplicated image media inputs from thumbnail + image_urls. */
function buildMedia(product: PlatformProduct) {
  const urls = [product.thumbnail_url, ...(product.image_urls ?? [])].filter(
    (u): u is string => Boolean(u),
  );
  const seen = new Set<string>();
  return urls
    .filter((u) => (seen.has(u) ? false : (seen.add(u), true)))
    .map((u) => ({
      originalSource: u,
      mediaContentType: "IMAGE" as const,
      alt: product.name,
    }));
}

function productInput(product: PlatformProduct) {
  return {
    title: product.name,
    descriptionHtml: product.description ?? "",
    productType: product.category ?? "",
    tags: product.category ? [product.category] : [],
    status: "ACTIVE",
  };
}

/** The store's first location, used to stock synced products. Cached per call site. */
export async function getPrimaryLocationId(
  admin: AdminGraphql,
): Promise<string> {
  const data = await run<{ locations: { nodes: Array<{ id: string }> } }>(
    admin,
    `#graphql
      query PrimaryLocation { locations(first: 1) { nodes { id } } }`,
    {},
  );
  const id = data.locations.nodes[0]?.id;
  if (!id) throw new ProductSyncError("Store has no active location.");
  return id;
}

async function setVariant(
  admin: AdminGraphql,
  productId: string,
  variantId: string,
  product: PlatformProduct,
) {
  const data = await run<{
    productVariantsBulkUpdate: {
      productVariants: Array<{ id: string }> | null;
      userErrors: UserError[];
    };
  }>(
    admin,
    `#graphql
      mutation SetVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          productVariants { id }
          userErrors { field message }
        }
      }`,
    {
      productId,
      variants: [
        {
          id: variantId,
          price: String(product.merchant_price_dzd),
          inventoryItem: {
            tracked: true,
            ...(product.sku ? { sku: product.sku } : {}),
          },
        },
      ],
    },
  );
  throwOnUserErrors(
    data.productVariantsBulkUpdate.userErrors,
    "Updating variant",
  );
}

async function setInventoryQuantity(
  admin: AdminGraphql,
  inventoryItemId: string,
  locationId: string,
  quantity: number,
) {
  const data = await run<{
    inventorySetQuantities: { userErrors: UserError[] };
  }>(
    admin,
    `#graphql
      mutation SetInventory($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          userErrors { field message }
        }
      }`,
    {
      input: {
        // Set on_hand (always settable on an active item). available is derived
        // and Shopify rejects setting it directly in some cases.
        name: "on_hand",
        reason: "correction",
        ignoreCompareQuantity: true,
        quantities: [
          { inventoryItemId, locationId, quantity: Math.max(0, quantity) },
        ],
      },
    },
  );
  throwOnUserErrors(
    data.inventorySetQuantities.userErrors,
    "Setting inventory",
  );
}

async function createProduct(
  admin: AdminGraphql,
  shop: string,
  product: PlatformProduct,
  locationId: string,
) {
  const data = await run<{
    productCreate: {
      product: {
        id: string;
        variants: { nodes: Array<{ id: string; inventoryItem: { id: string } }> };
      } | null;
      userErrors: UserError[];
    };
  }>(
    admin,
    `#graphql
      mutation CreateProduct($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
        productCreate(product: $product, media: $media) {
          product {
            id
            variants(first: 1) { nodes { id inventoryItem { id } } }
          }
          userErrors { field message }
        }
      }`,
    { product: productInput(product), media: buildMedia(product) },
  );
  throwOnUserErrors(data.productCreate.userErrors, "Creating product");

  const created = data.productCreate.product;
  const variant = created?.variants.nodes[0];
  if (!created || !variant) {
    throw new ProductSyncError("Shopify did not return the created product.");
  }

  // Record the mapping immediately after creation, so that if a later step
  // fails, a retry updates this product instead of creating a duplicate.
  await prisma.productMapping.upsert({
    where: {
      shop_platformProductId: { shop, platformProductId: product.id },
    },
    create: {
      shop,
      platformProductId: product.id,
      shopifyProductId: created.id,
      shopifyVariantId: variant.id,
    },
    update: {
      shopifyProductId: created.id,
      shopifyVariantId: variant.id,
    },
  });

  await setVariant(admin, created.id, variant.id, product);
  // productCreate already activates the inventory item at the location, so we
  // set the quantity directly (re-activating would error "already active").
  await setInventoryQuantity(
    admin,
    variant.inventoryItem.id,
    locationId,
    product.stock_qty,
  );

  return { shopifyProductId: created.id, shopifyVariantId: variant.id };
}

async function updateProduct(
  admin: AdminGraphql,
  shop: string,
  product: PlatformProduct,
  locationId: string,
  mapping: { shopifyProductId: string; shopifyVariantId: string },
) {
  const data = await run<{
    productUpdate: { product: { id: string } | null; userErrors: UserError[] };
  }>(
    admin,
    `#graphql
      mutation UpdateProduct($product: ProductUpdateInput!) {
        productUpdate(product: $product) {
          product { id }
          userErrors { field message }
        }
      }`,
    { product: { id: mapping.shopifyProductId, ...productInput(product) } },
  );
  throwOnUserErrors(data.productUpdate.userErrors, "Updating product");

  await setVariant(
    admin,
    mapping.shopifyProductId,
    mapping.shopifyVariantId,
    product,
  );

  // Look up the variant's inventory item to set on-hand for the existing variant.
  const inv = await run<{
    productVariant: { inventoryItem: { id: string } } | null;
  }>(
    admin,
    `#graphql
      query VariantInventory($id: ID!) {
        productVariant(id: $id) { inventoryItem { id } }
      }`,
    { id: mapping.shopifyVariantId },
  );
  const inventoryItemId = inv.productVariant?.inventoryItem.id;
  if (inventoryItemId) {
    await setInventoryQuantity(
      admin,
      inventoryItemId,
      locationId,
      product.stock_qty,
    );
  }

  await prisma.productMapping.update({
    where: {
      shop_platformProductId: { shop, platformProductId: product.id },
    },
    data: { lastSyncedAt: new Date() },
  });

  return {
    shopifyProductId: mapping.shopifyProductId,
    shopifyVariantId: mapping.shopifyVariantId,
  };
}

/**
 * Sync one Platform product into Shopify. Creates if unmapped, updates if mapped
 * (no duplicates). Returns the Shopify ids.
 */
export async function syncProduct(
  admin: AdminGraphql,
  shop: string,
  product: PlatformProduct,
  locationId?: string,
) {
  const locId = locationId ?? (await getPrimaryLocationId(admin));
  const mapping = await prisma.productMapping.findUnique({
    where: { shop_platformProductId: { shop, platformProductId: product.id } },
  });

  if (mapping) {
    return updateProduct(admin, shop, product, locId, mapping);
  }
  return createProduct(admin, shop, product, locId);
}
