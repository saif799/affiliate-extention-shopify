import { getPlatformApiKey } from "../settings.server";
import { HttpPlatformClient } from "./http-client.server";
import { MockPlatformClient } from "./mock-client.server";
import { PlatformApiError, type PlatformClient } from "./types";

export type { PlatformClient } from "./types";
export { PlatformApiError } from "./types";

/**
 * Resolve the Platform API client for a shop.
 * - If PLATFORM_API_BASE_URL is set, use the real HTTP client with the shop's
 *   stored (decrypted) API key. Missing key -> PlatformApiError (surfaced in UI).
 * - Otherwise, fall back to the in-memory mock so dev is fully testable.
 */
export async function getPlatformClient(shop: string): Promise<PlatformClient> {
  const baseUrl = process.env.PLATFORM_API_BASE_URL;

  if (!baseUrl) {
    return new MockPlatformClient();
  }

  const apiKey = await getPlatformApiKey(shop);
  if (!apiKey) {
    throw new PlatformApiError(
      "No Platform API key is configured for this store. Add it on the Settings page.",
    );
  }

  return new HttpPlatformClient(baseUrl, apiKey);
}

export function isPlatformConfigured(): boolean {
  return Boolean(process.env.PLATFORM_API_BASE_URL);
}
