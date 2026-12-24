import type { Stripe, StripeConstructorOptions } from "@stripe/stripe-js";
import { useNuxtApp } from "nuxt/app";
import { getCurrentInstance, markRaw, onMounted, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import { isSecret } from "../utils/secretKey";

interface ClientStripeConfig {
  publishableKey?: string
  options?: StripeConstructorOptions
  manualClientLoad?: boolean
}

interface ClientStripeStore {
  stripe: Ref<Stripe | null>
  isLoading: Ref<boolean>
  // Loads whose result is not stored yet, keyed by publishable key + options: concurrent calls
  // share one promise
  pending: Map<string, Promise<Stripe | null>>
  // Instances loaded with another key or explicit options, so repeated calls get the same one
  // back instead of a new Stripe instance (and a new controller iframe) per call
  instances: Map<string, Stripe>
  hydrated: boolean
  // Changes of the refs that wait for the hydration
  waiting: (() => void)[]
}

// Kept on the Nuxt app instance, not in useState: the Stripe.js instance is not serializable, and
// everything in useState ends up in `nuxtApp.payload.state`, which Nuxt serializes (SSR payload,
// `reloadNuxtApp({ persistState: true })`, the chunk-error reload).
const STORE_KEY = "_stripeClient";

function useStore(nuxtApp: object): ClientStripeStore {
  const host = nuxtApp as { [STORE_KEY]?: ClientStripeStore };
  host[STORE_KEY] ??= {
    stripe: shallowRef<Stripe | null>(null),
    isLoading: ref(false),
    pending: new Map(),
    instances: new Map(),
    hydrated: false,
    waiting: [],
  };
  return host[STORE_KEY];
}

type StripeJs = typeof import("@stripe/stripe-js");
let stripeJsImport: Promise<StripeJs> | undefined;

function importStripeJs(): Promise<StripeJs> {
  stripeJsImport ??= import("@stripe/stripe-js").catch((error) => {
    // Allow a later call to retry (e.g. after a failed chunk request)
    stripeJsImport = undefined;
    throw error;
  });
  return stripeJsImport;
}

// JSON with sorted object keys, so `{ a, b }` and `{ b, a }` are the same load
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const source = val as Record<string, unknown>;
      return Object.fromEntries(Object.keys(source).sort().map(k => [k, source[k]]));
    }
    return val;
  });
}

// Runs `publish` now, or after the hydration of a page that was rendered on the server. The server
// renders without an instance and without a loading state, so the refs must not change before the
// client has rendered the same.
function afterHydration(nuxtApp: ReturnType<typeof useNuxtApp>, publish: () => void) {
  const store = useStore(nuxtApp);
  if (store.hydrated || !nuxtApp.isHydrating || !nuxtApp.payload.serverRendered) {
    publish();
    return;
  }
  store.waiting.push(publish);
  if (store.waiting.length === 1) nuxtApp.hooks.hookOnce("app:suspense:resolve", () => finishHydration(store));
}

function finishHydration(store: ClientStripeStore) {
  store.hydrated = true;
  for (const publish of store.waiting.splice(0)) publish();
}

export function useClientStripe() {
  const nuxtApp = useNuxtApp();
  const store = useStore(nuxtApp);
  const { stripe, isLoading, pending, instances } = store;

  /**
   * Loads Stripe.js.
   *
   * Without arguments (or with the same publishable key and options as configured) this loads the
   * shared instance from the module config: it is stored in `stripe` and reused by every caller.
   * With another key or other options (e.g. `{ stripeAccount }` for Stripe Connect) a separate
   * instance is created and returned, and the shared `stripe` ref and `isLoading` are left
   * untouched. Calling it again with the same key and options returns that same instance.
   * Explicit options replace the configured ones, they are not merged.
   * Called while a page of the server hydrates (setup, plugins), it still returns the instance, but
   * `stripe` and `isLoading` only change after the hydration.
   */
  async function _loadStripe(
    key?: string,
    options?: StripeConstructorOptions
  ): Promise<Stripe | null> {
    // `@click="loadStripe"` passes the click event as first argument: treat anything that is not
    // a string as "no key given" instead of handing it to Stripe.js
    if (typeof key !== "string") key = undefined;
    if (options === null || typeof options !== "object") options = undefined;

    // Stripe.js only exists in the browser (its loader resolves null during SSR). Returning early
    // also keeps `isLoading` false on the server, so a call that is not awaited in setup cannot
    // render a loading state into the HTML that the client then has to correct.
    if (import.meta.server) return null;

    const config = (nuxtApp.$config.public.stripe ?? {}) as ClientStripeConfig;
    const _key = key ?? config.publishableKey;
    const _options = options ?? config.options;

    if (isSecret(_key)) {
      console.error("[@shooteger/nuxt-stripe] A secret key (sk_... / rk_...) was passed as publishable key. Stripe.js is not loaded: use your publishable key (pk_...) in the browser and roll the secret key if it was exposed.");
      return null;
    }

    // Shared = the same key and options as configured, however they were passed. Comparing the
    // cache keys keeps this in step with the in-flight map: `loadStripe(undefined, {})` joins the
    // shared load and fills the shared ref instead of creating a twin instance.
    const cacheKey = stableStringify([_key, _options ?? null]);
    const isShared = cacheKey === stableStringify([config.publishableKey, config.options ?? null]);

    if (isShared) {
      if (stripe.value) return stripe.value;
    } else {
      const cached = instances.get(cacheKey);
      if (cached) return cached;
    }

    // After the lookup above: `stripe.value` may have been set by hand (e.g. with a key fetched
    // from an API), then there is an instance to return although no key is configured
    if (!_key) {
      console.warn("[@shooteger/nuxt-stripe] No publishable key provided. Set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY in your .env (the old name NUXT_PUBLIC_STRIPE_KEY is no longer read).");
      return null;
    }

    const inFlight = pending.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    // What the cache key says is what gets loaded: `_options` can be a reactive object that changes
    // while Stripe.js loads, e.g. to another connected account
    const loadOptions: StripeConstructorOptions | undefined = JSON.parse(cacheKey)[1] ?? undefined;

    const load = (async () => {
      // Safety net — @stripe/stripe-js is an optional peer dependency
      let loadStripe: StripeJs["loadStripe"];
      try {
        loadStripe = (await importStripeJs()).loadStripe;
      } catch (error) {
        console.error("[@shooteger/nuxt-stripe] Could not import @stripe/stripe-js. Install it to use useClientStripe().", error);
        return null;
      }

      try {
        // markRaw: keeps the instance from being wrapped in a Vue proxy when it is put into
        // reactive state (a proxy is a different object than the one returned here)
        const instance = await loadStripe(_key, loadOptions);
        return instance ? markRaw(instance) : null;
      } catch (error) {
        console.error("[@shooteger/nuxt-stripe] Failed to load Stripe client:", error);
        return null;
      }
    })();

    pending.set(cacheKey, load);

    if (!isShared) {
      const instance = await load;
      if (instance) instances.set(cacheKey, instance);
      pending.delete(cacheKey);
      return instance;
    }

    // isLoading describes the shared instance only: loading a separate one (another key, a
    // connected account) must not flip `v-if="isLoading"` branches that guard the shared one
    afterHydration(nuxtApp, () => isLoading.value = pending.has(cacheKey));
    const instance = await load;
    afterHydration(nuxtApp, () => {
      if (instance) stripe.value = instance;
      isLoading.value = false;
      pending.delete(cacheKey);
    });
    return instance;
  }

  // Only register the auto-load when called from a component's setup; elsewhere (plugins,
  // middleware, after an `await` in setup) onMounted would just emit a Vue warning and never run.
  if (getCurrentInstance()) {
    // Vue mounts the components of a hydrated page together, when all of them have rendered. Nuxt
    // ends the hydration later, after the `page:finish` hooks: without this, `stripe.value` would
    // still be null after `await loadStripe()` in the onMounted of a component.
    onMounted(() => finishHydration(store));

    onMounted(async () => {
      const config = (nuxtApp.$config.public.stripe ?? {}) as ClientStripeConfig;
      if (config.manualClientLoad) return;

      if (!stripe.value) {
        await _loadStripe();
      }
    });
  }

  return {
    loadStripe: _loadStripe,
    stripe,
    isLoading,
  };
}
