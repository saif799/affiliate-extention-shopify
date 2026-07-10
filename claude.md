# Build Spec — Affiliate Attribution + Product Sync Shopify App

This document is the build brief for a Shopify app. Read it fully before writing code. Where a decision is genuinely ambiguous, ask before guessing.

---

## 0. Context & what already exists

- The Shopify app is **already scaffolded and installed** by the project owner using the official **Remix + Shopify App Template (Node/TS)**.
- The app already has the `read_orders` / `orders/create` webhook access granted by the owner.
- The owner runs a separate **affiliate/dropshipping platform** ("the Platform") with its own Postgres DB (Drizzle ORM). The Platform issues a **unique affiliate ID per affiliate**.
- Merchants in the target market (Algeria) take orders through the **EasySell COD Form & Upsells** app, NOT Shopify native checkout. There is **no cart and no native checkout** in the buyer flow. EasySell renders a COD order form on the product page (embedded or popup) and creates the order server-side. EasySell supports **custom fields** that are written onto the order and **confirmed to appear in the `orders/create` webhook payload**.
- Therefore the attribution strategy is: **capture affiliate ID in the browser → write it into a hidden EasySell custom field → read it off the order webhook.** This is verified to work. Do NOT build cart-attribute, cart-metafield, permalink, or phone-matching approaches — they do not apply to this buyer flow.

### Scope guardrail
This app **only** targets merchants using EasySell (or a COD form that exposes a same-origin custom field). This is intentional and accepted. Do not add fallback attribution mechanisms (phone matching, etc.) unless explicitly asked.

---

## 1. Required Shopify access scopes

The owner will add these scopes to the app config. Confirm these are present:

- `read_orders` — to receive `orders/create` webhook and read order data. (Already granted.)
- `write_products`, `read_products` — to create/update products during product sync.
- `write_inventory`, `read_inventory` — to set stock levels on synced products.
- `read_themes` (optional) — only if you implement the deep-link that auto-activates the app embed; otherwise the merchant activates it manually.

The app must also register the `app/uninstalled` webhook for cleanup (mark shop inactive, stop syncing).

---

## 2. The three features to build

### Feature A — Theme App Extension (app embed): capture + autofill
A theme app extension containing **one app embed block** (target `body`). This is the storefront-side capture script. It must:

1. On every storefront page load, read the affiliate identifier from the URL query param.
   - The param **name is configurable per merchant** (default `ref`). The script must fetch the merchant's config (param name + attribution window) — see "Config delivery" below.
2. If the param is present, store the value in **both a first-party cookie and localStorage**, with an expiry equal to the merchant's configured **attribution window** (default 30 days). Also store a capture timestamp. Re-capture overwrites with the newest value (last-click wins).
3. On every page load (even without the param), if a stored, non-expired affiliate ID exists, **locate the EasySell custom field input** and set its value to the stored affiliate ID, then visually hide that field (CSS `display:none` on its container).
   - The EasySell custom field will have a known identifier (the merchant/owner names the field e.g. `affiliate_id` in EasySell's form builder). The script must locate the input by a configurable selector/field-name (default field key `affiliate_id`).
   - EasySell forms can render **inline (embedded mode)** or as a **popup opened on "Buy" click**. The script must handle both: set the value on initial render AND re-apply on a DOM-mutation / form-open event, because the popup form may mount later. Use a `MutationObserver` (scoped, debounced) to detect the form appearing and re-apply the value. Do not assume the field exists at `DOMContentLoaded`.
   - The form is **same-origin theme DOM** (EasySell installs via app embed), so direct DOM access works. Do NOT attempt cross-origin iframe access.
4. Must be defensive: never throw in a way that blocks the page; wrap in try/catch; do nothing gracefully if no config or no field is found.
5. Must respect that other scripts may re-render the form — re-apply value idempotently, do not duplicate listeners (guard with a flag).

**Config delivery to the embed:** The embed needs the merchant's param name, attribution window, and custom-field key. Deliver this via an **App Proxy** endpoint (e.g. `/apps/affiliate/config`) that returns a small JSON `{ paramName, windowDays, fieldKey }` for the requesting shop. The embed fetches this once on load (cache in memory for the page). Rationale: keeps config server-side and changeable without the merchant editing anything. The app embed schema should also expose a simple **on/off toggle** so the merchant can disable it from the theme editor.

> Note for the implementer: app embed blocks are **deactivated by default** after install. The merchant must activate the embed in Theme Editor → App embeds. Build an onboarding step that surfaces this, and (optionally) generate the deep link that pre-activates it.

### Feature B — `orders/create` webhook handler: read + attribute
A webhook handler for `orders/create` that:

1. Verifies the Shopify HMAC signature (use the template's webhook verification).
2. Parses the order payload and extracts the affiliate ID from the EasySell custom field. **Confirm the exact location** — EasySell can write to `note_attributes` (array of `{name, value}`) or to an order metafield depending on its config. The owner tested it and the value DOES appear; the handler must read from `note_attributes` first (match on the configured `fieldKey`), and fall back to order metafields if not found there. Make the read location robust to both.
3. If an affiliate ID is found, **record the attribution** in the Platform DB: create an `attributions` row linking `{ shop, shopify_order_id, affiliate_id, order_total, currency, captured_at, raw_payload_ref }`. De-duplicate on `shopify_order_id` (webhooks can fire more than once — make the write idempotent / upsert).
4. If no affiliate ID is found, record nothing (or log as unattributed for the owner's diagnostics — owner's choice; default: log only).
5. Always return `200` quickly; do heavy work async if needed so Shopify doesn't retry due to timeout.

### Feature C — Embedded admin UI: product sync from Platform → Shopify
An embedded admin page (Polaris + App Bridge, per the Remix template) where the merchant:

1. **Browses the Platform catalog** — paginated, searchable list of Platform products. The app reads products **through the Platform's HTTP API** (NOT direct DB access). See "Platform API access" below.
   - **v1 behavior: fetch the entire active catalog.** Do NOT scope to a specific merchant/affiliate yet. The catalog is currently small. Filtering is done Platform-side (the API returns active, non-deleted products). The product schema in Section 3 documents the *shape* of what the API returns, not a table the app queries directly.
   - **Future (do NOT build now, but design so it's easy to add):** affiliates will select which products they want inside the Platform, and the app will fetch only that affiliate's selected subset — keyed by the same Platform credential used in v1. Keep the catalog-fetch function parameterized so adding a scope filter later is a one-line change.
2. **Clicks to add** a product to their Shopify store (per-product action; also allow multi-select "add selected"). On add, the app creates the product in Shopify via the GraphQL Admin API:
   - **Title** ← `products.name`
   - **Description (body_html)** ← `products.description`
   - **Images** ← `products.thumbnail_url` + `products.image_urls[]`
   - **Price** ← `products.merchant_price_dzd` (currency is DZD; the price value is the integer dinar amount — set as the variant price; confirm the store currency is DZD or handle accordingly)
   - **Inventory / stock** ← `products.stock_qty` (set inventory quantity on the default location; requires inventory scopes; enable inventory tracking)
   - **SKU** ← `products.sku` if present
   - **Category** ← `products.category` → map to a Shopify product type/tag
   - `video_url` → if present, append to description or skip (Shopify product video upload is more involved; default: skip video for v1, leave a TODO).
3. **Tracks the mapping** so the same Platform product isn't duplicated on re-sync. Store a `product_mappings` row `{ platform_product_id, shop, shopify_product_id, shopify_variant_id, last_synced_at }`. On re-add of an already-mapped product, **update** the existing Shopify product instead of creating a duplicate.
4. Surfaces an **onboarding/setup checklist**: (a) activate the app embed, (b) add the `affiliate_id` custom field in EasySell's form builder (with copy-paste instructions and the exact field key to use), (c) set the affiliate URL param name + attribution window. Persist these settings to the app's config store (read by the App Proxy in Feature A).

---

## 3. Platform product shape (returned by the Platform API)

The app reads products **via the Platform HTTP API** (never direct DB). The API returns objects with the fields below — this Drizzle schema is provided so you know the exact shape/types of each product object the API returns. The app does NOT query this table itself.

```ts
export const products = pgTable('products', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchant_id: uuid('merchant_id').notNull().references(() => merchantProfiles.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category'),
  thumbnail_url: text('thumbnail_url'),
  image_urls: text('image_urls').array(),
  video_url: text('video_url'),
  merchant_price_dzd: integer('merchant_price_dzd').notNull(),
  wholesale_price_dzd: integer('wholesale_price_dzd'),
  stock_qty: integer('stock_qty').notNull().default(0),
  low_stock_threshold: integer('low_stock_threshold').notNull().default(10),
  sku: text('sku'),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  updated_at: timestamp('updated_at').notNull().defaultNow().$onUpdate(() => new Date()),
  deleted_at: timestamp('deleted_at'),
});
```

Notes:
- `merchant_price_dzd` and `wholesale_price_dzd` are **integers in Algerian Dinar** (no decimals). Use `merchant_price_dzd` as the Shopify selling price.
- **v1 does not need a shop↔merchant identity mapping** — it fetches the whole active catalog via the Platform API using a single Platform credential (see Section 4.1). The per-affiliate scoping comes later.

## 4. Platform API access + tables the APP owns

### 4.1 Platform API access (RESOLVED)
- The app talks to the Platform over **HTTP API**, not direct DB.
- **Authentication: the merchant enters a Platform API key** in the app's onboarding screen. The app stores it (encrypted at rest) keyed by shop, and sends it on every Platform API call (e.g. `Authorization: Bearer <key>`).
- **v1:** the catalog endpoint returns the full active catalog for that key. (The same key is what will later scope to an affiliate's selected products — design the fetch function to accept an optional filter param now, unused in v1.)
- **TODO for owner:** confirm the Platform API base URL, the catalog endpoint path + response pagination shape, and the auth header format. Until provided, build against a thin `PlatformClient` interface with a single `listProducts({ cursor?, filter? })` method so the concrete endpoint can be dropped in.
- The app must handle Platform API failures gracefully (show an error state in the admin UI; never crash the embedded app).

### 4.2 Tables the APP owns
Define these in the app's own DB. Suggested:

```
app_shops            { shop (PK), platform_api_key_encrypted, installed_at, uninstalled_at, is_active }
app_settings         { shop (PK/FK), affiliate_param_name (default 'ref'), attribution_window_days (default 30), easysell_field_key (default 'affiliate_id'), embed_active (bool) }
product_mappings     { id, shop, platform_product_id, shopify_product_id, shopify_variant_id, last_synced_at, UNIQUE(shop, platform_product_id) }
attributions         { id, shop, shopify_order_id (UNIQUE per shop), affiliate_id, order_total, currency, captured_at, created_at }
```

---

## 5. Open questions to ASK THE OWNER before/while building (do not silently assume)

**RESOLVED (do not re-ask):**
- Shop↔merchant link: **not needed in v1** — fetch whole catalog via a merchant-entered Platform API key (Section 4.1).
- DB topology: **HTTP API, not direct DB** (Section 4.1).

**STILL OPEN:**
1. **Platform API details:** base URL, catalog endpoint path, pagination shape, auth header format. (Build against the `PlatformClient` interface until provided.)
2. **Store currency:** Are the target Shopify stores configured in DZD? If not, how should `merchant_price_dzd` be converted/handled?
3. **EasySell field write location:** Confirm from the owner's test whether the value landed in `note_attributes` or an order **metafield**, and the exact key string used. Build the reader to match what was observed (and keep the fallback).
4. **Affiliate ID → affiliate resolution:** Does the attribution record just store the raw affiliate ID (and the Platform resolves commission later), or should the app validate the affiliate ID against the Platform at webhook time? Default assumption: **store raw, let Platform resolve later.** Confirm.
5. **Multiple variants:** The Platform product model appears single-variant (one price, one stock). Confirm Shopify products should be created as single-variant. If variants are needed later, flag as out of scope for v1.

---

## 6. Build order (suggested)

1. App settings store + App Proxy config endpoint (Feature A's backend dependency).
2. Theme app extension: app embed block + capture/autofill script. Test against a real EasySell install in both embedded and popup modes.
3. `orders/create` webhook handler + `attributions` table. Test with a real EasySell order; confirm read location.
4. Embedded admin: onboarding checklist + settings UI.
5. Product sync: catalog browse + Shopify product create/update + `product_mappings`.
6. `app/uninstalled` cleanup.

## 7. Non-negotiable correctness points

- Webhook handler must verify HMAC and be idempotent (dedupe on `shopify_order_id`).
- Capture script must never block or break the storefront; fail silently.
- Autofill must handle the popup-mounts-late case via MutationObserver; do not assume the field exists at load.
- Product sync must not create duplicates on re-sync (use `product_mappings`).
- All affiliate-ID handling is last-click, same-device by design; do not over-promise cross-device.
- Per-merchant config (param name, window, field key) must come from settings, never hardcoded.

---

## 8. What NOT to build (explicit out-of-scope for v1)

- Phone-number reconciliation / fuzzy matching.
- Cart attributes / cart metafields / permalinks / checkout UI extensions.
- Support for COD form apps other than EasySell (and same-origin custom-field equivalents).
- Product video upload to Shopify.
- Multi-variant product creation.
- Cross-device attribution.