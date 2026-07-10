import type { AppSettings, AppShop } from "@prisma/client";
import prisma from "../db.server";
import { decrypt, encrypt } from "./crypto.server";

// Per-shop settings + shop lifecycle helpers. Reused by the App Proxy (Feature A),
// the orders/create webhook (Feature B), and the admin UI (Feature C).

export const DEFAULT_SETTINGS = {
  affiliateParamName: "ref",
  attributionWindowDays: 30,
  easysellFieldKey: "affiliate_id",
  embedActive: false,
} as const;

export type ShopSettings = {
  affiliateParamName: string;
  attributionWindowDays: number;
  easysellFieldKey: string;
  embedActive: boolean;
};

/** Settings row for a shop, falling back to defaults when none exists yet. */
export async function getSettings(shop: string): Promise<ShopSettings> {
  const row = await prisma.appSettings.findUnique({ where: { shop } });
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    affiliateParamName: row.affiliateParamName,
    attributionWindowDays: row.attributionWindowDays,
    easysellFieldKey: row.easysellFieldKey,
    embedActive: row.embedActive,
  };
}

export async function upsertSettings(
  shop: string,
  partial: Partial<ShopSettings>,
): Promise<AppSettings> {
  return prisma.appSettings.upsert({
    where: { shop },
    create: { shop, ...partial },
    update: { ...partial },
  });
}

/** Create/refresh the AppShop row on install or app load. */
export async function ensureShop(shop: string): Promise<AppShop> {
  return prisma.appShop.upsert({
    where: { shop },
    create: { shop, isActive: true },
    update: { isActive: true, uninstalledAt: null },
  });
}

export async function getShop(shop: string): Promise<AppShop | null> {
  return prisma.appShop.findUnique({ where: { shop } });
}

/** Mark a shop inactive on app/uninstalled so we stop syncing/attributing. */
export async function markUninstalled(shop: string): Promise<void> {
  await prisma.appShop.updateMany({
    where: { shop },
    data: { isActive: false, uninstalledAt: new Date() },
  });
}

/** Encrypt and store the merchant's Platform API key. */
export async function setPlatformApiKey(
  shop: string,
  plaintextKey: string,
): Promise<void> {
  const platformApiKeyEncrypted = encrypt(plaintextKey);
  await prisma.appShop.upsert({
    where: { shop },
    create: { shop, platformApiKeyEncrypted, isActive: true },
    update: { platformApiKeyEncrypted },
  });
}

/** Decrypt the stored Platform API key, or null if none/undecryptable. */
export async function getPlatformApiKey(shop: string): Promise<string | null> {
  const row = await prisma.appShop.findUnique({ where: { shop } });
  if (!row?.platformApiKeyEncrypted) return null;
  try {
    return decrypt(row.platformApiKeyEncrypted);
  } catch {
    return null;
  }
}

export async function hasPlatformApiKey(shop: string): Promise<boolean> {
  const row = await prisma.appShop.findUnique({
    where: { shop },
    select: { platformApiKeyEncrypted: true },
  });
  return Boolean(row?.platformApiKeyEncrypted);
}
