import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineNuxtModule, createResolver, addServerImports, addTypeTemplate, useLogger } from "@nuxt/kit";
import type { NuxtModule } from "@nuxt/schema";
import defu, { createDefu } from "defu";
import type Stripe from "stripe";
import type { StripeConstructorOptions } from "@stripe/stripe-js";

type StripeConfig = ConstructorParameters<typeof Stripe>[1];

export interface ServerStripeOptions {
  secretKey?: string;
  options?: StripeConfig;
}

export interface ClientStripeOptions {
  publishableKey?: string;
  options?: StripeConstructorOptions;
  manualClientLoad?: boolean;
}

export interface ModuleOptions {
  server: ServerStripeOptions;
  client: ClientStripeOptions & { manualClientLoad?: boolean };
}

// Merges runtimeConfig (first argument, wins) over the module options:
// - an empty string does not override a value, so the usual `runtimeConfig: { stripe: { secretKey: '' } }`
//   placeholder for NUXT_STRIPE_SECRET_KEY keeps a key given in the module options
// - arrays are replaced instead of concatenated (defu's default would duplicate entries)
const mergeConfig = createDefu((object, key, value) => {
  if (value === "" && object[key]) {
    return true;
  }
  if (Array.isArray(object[key]) && Array.isArray(value)) {
    (object as Record<PropertyKey, unknown>)[key] = value;
    return true;
  }
});

function isInstalled(id: string, rootDir: string): boolean {
  try {
    createRequire(`${rootDir}/`).resolve(id);
    return true;
  } catch {
    return false;
  }
}

function isSerializable(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") return false;
  if (typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every(isSerializable);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).every(isSerializable);
}

const module: NuxtModule<ModuleOptions> =defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@shooteger/nuxt-stripe",
    configKey: "stripe",
    compatibility: {
      nuxt: ">=3.21.0",
    },
  },
  defaults: {
    server: { secretKey: '', options: {} },
    client: { manualClientLoad: false, publishableKey: '', options: {} },
  },
  setup(options, nuxt) {
    const { resolve } = createResolver(import.meta.url);
    const logger = useLogger("@shooteger/nuxt-stripe");

    // Written through untyped views: the RuntimeConfig type Nuxt generates for the consuming app
    // is derived from that app's config, so assigning to it directly does not type-check there.
    const publicConfig = nuxt.options.runtimeConfig.public as Record<string, unknown>;
    const clientConfig = mergeConfig(
      (publicConfig.stripe ?? {}) as Partial<ClientStripeOptions>,
      options.client
    ) as ClientStripeOptions;
    publicConfig.stripe = clientConfig;

    const privateConfig = nuxt.options.runtimeConfig as Record<string, unknown>;
    const serverConfig = mergeConfig(
      (privateConfig.stripe ?? {}) as Partial<ServerStripeOptions>,
      options.server
    ) as ServerStripeOptions;
    privateConfig.stripe = serverConfig;

    // The public runtime config is sent to every visitor: refuse to build with a secret key in it
    if (typeof clientConfig.publishableKey === "string" && /^(?:sk|rk)_/.test(clientConfig.publishableKey)) {
      throw new Error("[@shooteger/nuxt-stripe] `stripe.client.publishableKey` is a secret key (sk_... / rk_...). It would be exposed to the browser. Use your publishable key (pk_...) there and put the secret key in `stripe.server.secretKey` or NUXT_STRIPE_SECRET_KEY.");
    }

    // Runtime config is serialized into the server bundle, so functions and class instances
    // (httpClient, httpAgent, authenticator, ...) do not survive
    const lost = Object.entries(serverConfig.options ?? {})
      .filter(([, value]) => !isSerializable(value))
      .map(([name]) => name);
    if (lost.length) {
      logger.warn(`\`stripe.server.options\` contains values that cannot be passed through the runtime config and will be dropped: ${lost.join(", ")}. Create the Stripe client yourself (\`new Stripe(key, options)\`) if you need them.`);
    }

    const runtimeDir = fileURLToPath(new URL("./runtime", import.meta.url));
    nuxt.options.build.transpile.push(runtimeDir);

    // Pre-bundle Stripe.js in dev: Vite otherwise discovers it on the first useClientStripe() call
    // and reloads the page. Only when it is installed, it is an optional peer dependency.
    if (isInstalled("@stripe/stripe-js", nuxt.options.rootDir)) {
      nuxt.options.vite ||= {};
      nuxt.options.vite.optimizeDeps ||= {};
      nuxt.options.vite.optimizeDeps.include ||= [];
      if (!nuxt.options.vite.optimizeDeps.include.includes("@stripe/stripe-js")) {
        nuxt.options.vite.optimizeDeps.include.push("@stripe/stripe-js");
      }
    }

    nuxt.hook("imports:dirs", (dirs: string[]) => {
      dirs.push(resolve(runtimeDir, "composables"));
    });

    // Registered on nuxt.options.alias (not only in Nitro) so the alias also lands in every
    // generated tsconfig — Nuxt 4's app tsconfig type-checks server routes for typed $fetch.
    nuxt.options.alias["#stripe/server"] = resolve(runtimeDir, "server/services");

    addServerImports([
      { name: "useServerStripe", from: resolve(runtimeDir, "server/services/useServerStripe") },
    ]);

    addTypeTemplate({
      filename: "types/nuxt-stripe.d.ts",
      getContents: () => `declare module 'h3' {
  interface H3EventContext {
    /** Per-request Stripe instance cached by useServerStripe() */
    _stripe?: import('stripe').default
  }
}

export {}
`,
    }, { nitro: true, nuxt: true });

    nuxt.hook("nitro:config", (nitroConfig) => {
      // `externals` is only typed when nitropack's types resolve, so don't depend on them here
      const config = nitroConfig as { externals?: unknown };
      config.externals = defu(
        config.externals && typeof config.externals === "object" ? config.externals as Record<string, unknown> : {},
        { inline: [resolve("./runtime")] }
      );
    });
  },
});

export default module;

export * from './types'
