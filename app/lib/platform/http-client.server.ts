import {
  PlatformApiError,
  type ListProductsArgs,
  type ListProductsResult,
  type PlatformClient,
  type PlatformProduct,
} from "./types";

// Concrete Platform API client. The exact base URL / endpoint path / pagination
// shape / auth header are still TODO for the owner (CLAUDE.md §5.1); this is the
// thin drop-in implementation against the documented interface.

export class HttpPlatformClient implements PlatformClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  async listProducts(args: ListProductsArgs = {}): Promise<ListProductsResult> {
    const url = new URL(
      "/products",
      this.baseUrl.endsWith("/") ? this.baseUrl : this.baseUrl + "/",
    );
    if (args.cursor) url.searchParams.set("cursor", args.cursor);
    // v1: filter is unused. When per-affiliate scoping lands, forward it here.
    if (args.filter) {
      for (const [k, v] of Object.entries(args.filter)) {
        url.searchParams.set(k, v);
      }
    }

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
        },
      });
    } catch (cause) {
      throw new PlatformApiError(
        `Could not reach the Platform API at ${this.baseUrl}.`,
      );
    }

    if (!response.ok) {
      throw new PlatformApiError(
        `Platform API returned ${response.status}.`,
        response.status,
      );
    }

    const body = (await response.json().catch(() => null)) as {
      products?: PlatformProduct[];
      data?: PlatformProduct[];
      nextCursor?: string;
      next_cursor?: string;
    } | null;

    if (!body) {
      throw new PlatformApiError("Platform API returned an invalid response.");
    }

    return {
      products: body.products ?? body.data ?? [],
      nextCursor: body.nextCursor ?? body.next_cursor,
    };
  }
}
