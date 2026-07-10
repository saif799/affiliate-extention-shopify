import { useEffect, useState } from "react";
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
  getSettings,
  hasPlatformApiKey,
  setPlatformApiKey,
  upsertSettings,
} from "../lib/settings.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const settings = await getSettings(shop);
  const keyConfigured = await hasPlatformApiKey(shop);

  let currencyCode = "";
  try {
    const res = await admin.graphql(
      `#graphql
        query ShopCurrency { shop { currencyCode } }`,
    );
    const json = (await res.json()) as {
      data?: { shop?: { currencyCode?: string } };
    };
    currencyCode = json.data?.shop?.currencyCode ?? "";
  } catch {
    // non-fatal
  }

  return { settings, keyConfigured, currencyCode };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const form = await request.formData();
  const affiliateParamName =
    String(form.get("affiliateParamName") || "").trim() || "ref";
  const easysellFieldKey =
    String(form.get("easysellFieldKey") || "").trim() || "affiliate_id";
  const windowRaw = Number(form.get("attributionWindowDays"));
  const attributionWindowDays =
    Number.isFinite(windowRaw) && windowRaw > 0 ? Math.floor(windowRaw) : 30;
  const embedActive = form.get("embedActive") === "on";
  const platformApiKey = String(form.get("platformApiKey") || "").trim();

  await upsertSettings(shop, {
    affiliateParamName,
    easysellFieldKey,
    attributionWindowDays,
    embedActive,
  });

  if (platformApiKey) {
    await setPlatformApiKey(shop, platformApiKey);
  }

  return { ok: true };
};

export default function SettingsPage() {
  const { settings, keyConfigured, currencyCode } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [paramName, setParamName] = useState(settings.affiliateParamName);
  const [fieldKey, setFieldKey] = useState(settings.easysellFieldKey);
  const [windowDays, setWindowDays] = useState(
    String(settings.attributionWindowDays),
  );
  const [apiKey, setApiKey] = useState("");
  const [embedActive, setEmbedActive] = useState(settings.embedActive);

  const isSaving = fetcher.state !== "idle";
  const currencyWarning = Boolean(currencyCode) && currencyCode !== "DZD";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Settings saved");
      setApiKey("");
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const save = () => {
    const fd = new FormData();
    fd.append("affiliateParamName", paramName);
    fd.append("easysellFieldKey", fieldKey);
    fd.append("attributionWindowDays", windowDays);
    if (embedActive) fd.append("embedActive", "on");
    if (apiKey.trim()) fd.append("platformApiKey", apiKey.trim());
    fetcher.submit(fd, { method: "POST" });
  };

  return (
    <s-page heading="Settings">
      <s-button
        slot="primary-action"
        onClick={save}
        {...(isSaving ? { loading: true } : {})}
      >
        Save
      </s-button>

      {currencyWarning && (
        <s-banner tone="warning" heading="Store currency is not DZD">
          <s-paragraph>
            Your store currency is {currencyCode}. Platform prices are in
            Algerian Dinar (DZD) and are applied as-is. Set your store currency
            to DZD, or expect prices to be interpreted in {currencyCode}.
          </s-paragraph>
        </s-banner>
      )}

      <s-section heading="Attribution">
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Affiliate URL parameter name"
            details="The query param that carries the affiliate id (e.g. ?ref=ABC123)."
            value={paramName}
            onInput={(e) =>
              setParamName((e.target as HTMLInputElement).value)
            }
          />
          <s-number-field
            label="Attribution window (days)"
            details="How long a captured affiliate id stays valid (last-click wins)."
            value={windowDays}
            onInput={(e) =>
              setWindowDays((e.target as HTMLInputElement).value)
            }
          />
          <s-text-field
            label="EasySell custom field key"
            details="Must match the field key you create in EasySell's form builder."
            value={fieldKey}
            onInput={(e) =>
              setFieldKey((e.target as HTMLInputElement).value)
            }
          />
          <label
            style={{ display: "flex", gap: 8, alignItems: "center" }}
          >
            <input
              type="checkbox"
              checked={embedActive}
              onChange={(e) => setEmbedActive(e.target.checked)}
            />
            <s-text>I have activated the app embed in the theme editor</s-text>
          </label>
        </s-stack>
      </s-section>

      <s-section heading="Platform API">
        <s-stack direction="block" gap="base">
          <s-text tone={keyConfigured ? "success" : "neutral"}>
            {keyConfigured
              ? "A Platform API key is configured."
              : "No Platform API key configured yet."}
          </s-text>
          <s-password-field
            label="Platform API key"
            details="Stored encrypted. Leave blank to keep the current key."
            value={apiKey}
            onInput={(e) =>
              setApiKey((e.target as HTMLInputElement).value)
            }
          />
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="EasySell field setup">
        <s-paragraph>
          In EasySell&apos;s form builder, add a hidden custom field with the key{" "}
          <s-text type="strong">{fieldKey}</s-text>. The capture script fills
          it automatically and hides it from buyers.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
