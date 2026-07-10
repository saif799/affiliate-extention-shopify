import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getSettings, hasPlatformApiKey } from "../lib/settings.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [settings, settingsRow, keyConfigured, syncedCount, attributionCount] =
    await Promise.all([
      getSettings(shop),
      prisma.appSettings.findUnique({ where: { shop } }),
      hasPlatformApiKey(shop),
      prisma.productMapping.count({ where: { shop } }),
      prisma.attribution.count({ where: { shop } }),
    ]);

  return {
    shop,
    fieldKey: settings.easysellFieldKey,
    paramName: settings.affiliateParamName,
    windowDays: settings.attributionWindowDays,
    embedActive: settings.embedActive,
    hasSettingsRow: Boolean(settingsRow),
    keyConfigured,
    syncedCount,
    attributionCount,
    embedDeepLink: `https://${shop}/admin/themes/current/editor?context=apps`,
  };
};

type StepTone = "success" | "warning" | "info";

function StepBadge({ tone, label }: { tone: StepTone; label: string }) {
  return <s-badge tone={tone}>{label}</s-badge>;
}

export default function Home() {
  const data = useLoaderData<typeof loader>();

  return (
    <s-page heading="Affiliate attribution & product sync">
      <s-section heading="Setup checklist">
        <s-stack direction="block" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small">
              <s-stack direction="inline" gap="small" alignItems="center">
                <StepBadge
                  tone={data.hasSettingsRow ? "success" : "warning"}
                  label={data.hasSettingsRow ? "Done" : "To do"}
                />
                <s-text type="strong">1. Configure attribution settings</s-text>
              </s-stack>
              <s-paragraph>
                Param name <s-text type="strong">{data.paramName}</s-text>,
                window <s-text type="strong">{data.windowDays} days</s-text>,
                field key <s-text type="strong">{data.fieldKey}</s-text>.{" "}
                <s-link href="/app/settings">Edit settings</s-link>
              </s-paragraph>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small">
              <s-stack direction="inline" gap="small" alignItems="center">
                <StepBadge
                  tone={data.embedActive ? "success" : "warning"}
                  label={data.embedActive ? "Done" : "To do"}
                />
                <s-text type="strong">2. Activate the app embed</s-text>
              </s-stack>
              <s-paragraph>
                App embeds are off by default. Open the theme editor, enable{" "}
                <s-text type="strong">Affiliate Capture</s-text> under App
                embeds, then confirm it on the{" "}
                <s-link href="/app/settings">Settings</s-link> page.
              </s-paragraph>
              <s-button
                onClick={() => window.open(data.embedDeepLink, "_blank")}
                variant="secondary"
              >
                Open theme editor
              </s-button>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small">
              <s-stack direction="inline" gap="small" alignItems="center">
                <StepBadge tone="info" label="Manual" />
                <s-text type="strong">
                  3. Add the EasySell custom field
                </s-text>
              </s-stack>
              <s-paragraph>
                In EasySell&apos;s form builder, add a hidden custom field with
                the exact key{" "}
                <s-text type="strong">{data.fieldKey}</s-text>. The capture
                script fills it on the product page and hides it from buyers, so
                the affiliate id rides along with every COD order.
              </s-paragraph>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small">
              <s-stack direction="inline" gap="small" alignItems="center">
                <StepBadge
                  tone={data.keyConfigured ? "success" : "warning"}
                  label={data.keyConfigured ? "Done" : "To do"}
                />
                <s-text type="strong">4. Connect your Platform API key</s-text>
              </s-stack>
              <s-paragraph>
                Required to browse and sync your Platform catalog.{" "}
                <s-link href="/app/settings">Add key</s-link>
              </s-paragraph>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small">
              <s-stack direction="inline" gap="small" alignItems="center">
                <StepBadge
                  tone={data.syncedCount > 0 ? "success" : "warning"}
                  label={data.syncedCount > 0 ? "Done" : "To do"}
                />
                <s-text type="strong">5. Sync your first product</s-text>
              </s-stack>
              <s-paragraph>
                Browse the Platform catalog and add products to your store.{" "}
                <s-link href="/app/products">Go to Products</s-link>
              </s-paragraph>
            </s-stack>
          </s-box>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="At a glance">
        <s-paragraph>
          <s-text>Synced products: </s-text>
          <s-text type="strong">{String(data.syncedCount)}</s-text>
        </s-paragraph>
        <s-paragraph>
          <s-text>Attributed orders: </s-text>
          <s-text type="strong">{String(data.attributionCount)}</s-text>
        </s-paragraph>
      </s-section>

      <s-section slot="aside" heading="How attribution works">
        <s-paragraph>
          A visitor lands on the store with{" "}
          <s-text type="strong">?{data.paramName}=AFFILIATE_ID</s-text>. The
          app embed stores it for {data.windowDays} days and fills it into the
          EasySell order form. When the order is created, the{" "}
          <s-text type="strong">{data.fieldKey}</s-text> value is read off
          the webhook and recorded as an attribution.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
