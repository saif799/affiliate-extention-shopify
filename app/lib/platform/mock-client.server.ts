import type {
  ListProductsArgs,
  ListProductsResult,
  PlatformClient,
  PlatformProduct,
} from "./types";

// In-memory mock used in dev when PLATFORM_API_BASE_URL is unset, so the catalog
// browse + product sync (Feature C) are fully testable before the real Platform
// API contract is finalized (CLAUDE.md §5.1).
//
// Image URLs use placehold.co (static .png, proper content-type, no redirect) so
// Shopify's media ingestion can fetch them reliably. picsum.photos redirects and
// rejects HEAD, which makes Shopify drop the image silently.

const SAMPLE: PlatformProduct[] = [
  {
    id: "p-1001",
    name: "Wireless Earbuds Pro",
    description: "<p>Bluetooth 5.3 earbuds with active noise cancellation.</p>",
    category: "Electronics",
    thumbnail_url: "https://placehold.co/600x600/4F46E5/FFFFFF.png?text=Earbuds",
    image_urls: ["https://placehold.co/600x600/6366F1/FFFFFF.png?text=Earbuds+2"],
    video_url: null,
    merchant_price_dzd: 4500,
    wholesale_price_dzd: 3200,
    stock_qty: 120,
    low_stock_threshold: 10,
    sku: "EARBUDS-PRO-01",
    is_active: true,
  },
  {
    id: "p-1002",
    name: "Smart Watch Series 6",
    description: "<p>Fitness tracking, heart rate, AMOLED display.</p>",
    category: "Electronics",
    thumbnail_url: "https://placehold.co/600x600/0EA5E9/FFFFFF.png?text=Watch",
    image_urls: [],
    video_url: null,
    merchant_price_dzd: 8900,
    wholesale_price_dzd: 6500,
    stock_qty: 45,
    low_stock_threshold: 10,
    sku: "WATCH-S6",
    is_active: true,
  },
  {
    id: "p-1003",
    name: "Leather Wallet",
    description: "<p>Genuine leather bifold wallet with RFID protection.</p>",
    category: "Accessories",
    thumbnail_url: "https://placehold.co/600x600/92400E/FFFFFF.png?text=Wallet",
    image_urls: null,
    video_url: null,
    merchant_price_dzd: 2200,
    wholesale_price_dzd: 1400,
    stock_qty: 0,
    low_stock_threshold: 10,
    sku: null,
    is_active: true,
  },
  {
    id: "p-1004",
    name: "Portable Blender",
    description: "<p>USB-rechargeable personal blender, 380ml.</p>",
    category: "Home & Kitchen",
    thumbnail_url: "https://placehold.co/600x600/059669/FFFFFF.png?text=Blender",
    image_urls: ["https://placehold.co/600x600/10B981/FFFFFF.png?text=Blender+2"],
    video_url: null,
    merchant_price_dzd: 3600,
    wholesale_price_dzd: 2500,
    stock_qty: 80,
    low_stock_threshold: 15,
    sku: "BLEND-380",
    is_active: true,
  },
  {
    id: "p-1005",
    name: "LED Desk Lamp",
    description: "<p>Dimmable LED lamp with USB charging port.</p>",
    category: "Home & Kitchen",
    thumbnail_url: "https://placehold.co/600x600/F59E0B/111111.png?text=Lamp",
    image_urls: [],
    video_url: null,
    merchant_price_dzd: 2800,
    wholesale_price_dzd: 1900,
    stock_qty: 60,
    low_stock_threshold: 10,
    sku: "LAMP-LED-01",
    is_active: true,
  },
  {
    id: "p-1006",
    name: "Yoga Mat",
    description: "<p>Non-slip 6mm TPE yoga mat with carry strap.</p>",
    category: "Sports",
    thumbnail_url: "https://placehold.co/600x600/10B981/FFFFFF.png?text=Yoga+Mat",
    image_urls: [],
    video_url: null,
    merchant_price_dzd: 3100,
    wholesale_price_dzd: 2000,
    stock_qty: 35,
    low_stock_threshold: 10,
    sku: "YOGA-6MM",
    is_active: true,
  },
  {
    id: "p-1007",
    name: "Stainless Steel Bottle",
    description: "<p>Insulated 750ml bottle, keeps drinks cold 24h.</p>",
    category: "Sports",
    thumbnail_url: "https://placehold.co/600x600/64748B/FFFFFF.png?text=Bottle",
    image_urls: ["https://placehold.co/600x600/475569/FFFFFF.png?text=Bottle+2"],
    video_url: null,
    merchant_price_dzd: 1900,
    wholesale_price_dzd: 1200,
    stock_qty: 200,
    low_stock_threshold: 20,
    sku: "BOTTLE-750",
    is_active: true,
  },
  {
    id: "p-1008",
    name: "Phone Tripod Stand",
    description: "<p>Flexible tripod with Bluetooth remote shutter.</p>",
    category: "Electronics",
    thumbnail_url: "https://placehold.co/600x600/1F2937/FFFFFF.png?text=Tripod",
    image_urls: [],
    video_url: null,
    merchant_price_dzd: 2400,
    wholesale_price_dzd: 1500,
    stock_qty: 90,
    low_stock_threshold: 10,
    sku: "TRIPOD-BT",
    is_active: true,
  },
];

export class MockPlatformClient implements PlatformClient {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async listProducts(_args: ListProductsArgs = {}): Promise<ListProductsResult> {
    return { products: SAMPLE.filter((p) => p.is_active), nextCursor: undefined };
  }
}
