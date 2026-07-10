/*
 * Affiliate Capture & Autofill (Feature A)
 * ----------------------------------------
 * 1. Fetch per-merchant config from the App Proxy (param name, window, field key).
 * 2. Capture the affiliate id from the URL (?<paramName>) into a cookie + localStorage
 *    (last-click wins, expiry = attribution window).
 * 3. Autofill the stored id into the EasySell COD custom field and hide it.
 *    Handles both inline forms and popups that mount late (MutationObserver).
 *
 * Hard rule: this script must NEVER throw in a way that blocks the storefront.
 * Every DOM/storage/network touch is wrapped; on any failure we do nothing.
 */
(function () {
  "use strict";

  var GLOBAL = window.__AFFILIATE_EMBED__ || {};
  if (GLOBAL.enabled === false) return; // merchant turned the embed off
  if (window.__AFFILIATE_EMBED_INIT__) return; // guard against double injection
  window.__AFFILIATE_EMBED_INIT__ = true;

  var PROXY_BASE = GLOBAL.proxyBase || "/apps/affiliate";
  var DEFAULTS = { paramName: "ref", windowDays: 30, fieldKey: "affiliate_id" };
  var STORAGE_KEY = "aff_ref";
  var DAY_MS = 86400000;

  // Run fn, swallowing any error so the page is never affected.
  function safe(fn, fallback) {
    try {
      return fn();
    } catch (e) {
      return fallback;
    }
  }

  // ---- storage -----------------------------------------------------------
  function setCookie(name, value, days) {
    safe(function () {
      var maxAge = Math.max(0, Math.floor(days * 86400));
      document.cookie =
        name +
        "=" +
        encodeURIComponent(value) +
        "; path=/; max-age=" +
        maxAge +
        "; SameSite=Lax";
    });
  }

  function getCookie(name) {
    return safe(function () {
      var m = document.cookie.match("(?:^|; )" + name + "=([^;]*)");
      return m ? decodeURIComponent(m[1]) : null;
    }, null);
  }

  function store(value, windowDays) {
    safe(function () {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ value: value, ts: Date.now(), windowDays: windowDays }),
      );
    });
    setCookie(STORAGE_KEY, value, windowDays);
  }

  // Returns the stored, non-expired affiliate id, or null.
  function readStored(windowDays) {
    var rec = safe(function () {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    }, null);

    if (rec && rec.value) {
      var win = (rec.windowDays || windowDays) * DAY_MS;
      if (!rec.ts || Date.now() - rec.ts <= win) return rec.value;
      safe(function () {
        localStorage.removeItem(STORAGE_KEY);
      });
      return null;
    }
    // Fall back to the cookie (auto-expires server-side via max-age).
    return getCookie(STORAGE_KEY);
  }

  // ---- capture -----------------------------------------------------------
  function capture(config) {
    var value = safe(function () {
      return new URLSearchParams(window.location.search).get(config.paramName);
    }, null);
    if (value) {
      value = value.trim();
      if (value) store(value, config.windowDays); // last-click overwrites
    }
  }

  // ---- autofill ----------------------------------------------------------
  var lastApplied = null; // value currently written into a field

  function findField(fieldKey) {
    var selectors = [
      'input[name="' + fieldKey + '"]',
      'input[id="' + fieldKey + '"]',
      '[data-field="' + fieldKey + '"]',
      'input[name="properties[' + fieldKey + ']"]',
      'textarea[name="' + fieldKey + '"]',
      'select[name="' + fieldKey + '"]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      var el = safe(function () {
        return document.querySelector(selectors[i]);
      }, null);
      if (el) return el;
    }
    return null;
  }

  function hideContainer(el) {
    safe(function () {
      var container =
        (el.closest &&
          el.closest(
            "[data-field], .form__field, .field, .input-group, .form-group",
          )) ||
        el.parentElement ||
        el;
      container.style.display = "none";
    });
  }

  function applyStored(config) {
    var value = readStored(config.windowDays);
    if (!value) return;

    var el = findField(config.fieldKey);
    if (!el) return;

    // Idempotent: if this exact value is already set, do nothing.
    if (el.value === value && lastApplied === value) return;

    safe(function () {
      el.value = value;
      // Notify any framework (React/Vue/EasySell) listening for changes.
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    hideContainer(el);
    lastApplied = value;
  }

  // ---- config fetch ------------------------------------------------------
  function fetchConfig() {
    return safe(function () {
      if (typeof fetch !== "function") return Promise.resolve(DEFAULTS);
      return fetch(PROXY_BASE + "/config", {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
      })
        .then(function (r) {
          return r && r.ok ? r.json() : DEFAULTS;
        })
        .then(function (cfg) {
          return {
            paramName: (cfg && cfg.paramName) || DEFAULTS.paramName,
            windowDays: (cfg && cfg.windowDays) || DEFAULTS.windowDays,
            fieldKey: (cfg && cfg.fieldKey) || DEFAULTS.fieldKey,
          };
        })
        .catch(function () {
          return DEFAULTS;
        });
    }, Promise.resolve(DEFAULTS));
  }

  // ---- watchers (handle late-mounting popup forms) -----------------------
  function installWatchers(config) {
    // Debounced MutationObserver scoped to body; childList only so our own
    // style changes don't retrigger it.
    safe(function () {
      if (typeof MutationObserver !== "function" || !document.body) return;
      var timer = null;
      var observer = new MutationObserver(function () {
        if (timer) return;
        timer = setTimeout(function () {
          timer = null;
          applyStored(config);
        }, 150);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });

    // EasySell popups often open on a "Buy" click — re-apply shortly after.
    safe(function () {
      document.addEventListener(
        "click",
        function () {
          setTimeout(function () {
            applyStored(config);
          }, 250);
        },
        true,
      );
    });
  }

  // ---- boot --------------------------------------------------------------
  function start() {
    safe(function () {
      fetchConfig().then(function (config) {
        capture(config);
        applyStored(config);
        installWatchers(config);
      });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
