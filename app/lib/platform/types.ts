// Shape of a product returned by the Platform HTTP API (CLAUDE.md §3).
// The app reads products via the API only — it never queries the Platform DB.
// Prices are integers in Algerian Dinar (DZD), no decimals.

export type PlatformProduct = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  thumbnail_url: string | null;
  image_urls: string[] | null;
  video_url: string | null;
  merchant_price_dzd: number;
  wholesale_price_dzd: number | null;
  stock_qty: number;
  low_stock_threshold: number;
  sku: string | null;
  is_active: boolean;
};

export type ListProductsArgs = {
  cursor?: string;
  /**
   * Reserved for future per-affiliate scoping (CLAUDE.md §2.C/§4.1). Unused in
   * v1 — the API returns the full active catalog for the supplied key.
   */
  filter?: Record<string, string>;
};

export type ListProductsResult = {
  products: PlatformProduct[];
  nextCursor?: string;
};

export interface PlatformClient {
  listProducts(args?: ListProductsArgs): Promise<ListProductsResult>;
}

/** Thrown when the Platform API is misconfigured or returns an error. */
export class PlatformApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PlatformApiError";
  }
}
