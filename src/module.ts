import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineNuxtModule, createResolver, addImports, addServerImports, addServerPlugin, addTypeTemplate, useLogger } from "@nuxt/kit";
import type { NuxtModule } from "@nuxt/schema";
import defu, { createDefu } from "defu";
import type Stripe from "stripe";
import type { StripeConstructorOptions } from "@stripe/stripe-js";
import { version } from "../package.json";
import { findSecret } from "./runtime/utils/secretKey";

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Deletes everything JSON cannot carry (functions, symbols, bigints, class instances) from a
// config object, in place, and returns the paths that were removed
function stripUnserializable(target: Record<string, unknown>, path: string): string[] {
  const removed: string[] = [];
  for (const [name, value] of Object.entries(target)) {
    const here = path ? `${path}.${name}` : name;
    if (value === null || value === undefined || ["string", "number", "boolean"].includes(typeof value)) {
      continue;
    }
    if (isPlainObject(value)) {
      removed.push(...stripUnserializable(value, here));
    } else if (Array.isArray(value) && value.every(item => item === null || ["string", "number", "boolean"].includes(typeof item) || isPlainObject(item))) {
      value.forEach((item, index) => {
        if (isPlainObject(item)) removed.push(...stripUnserializable(item, `${here}[${index}]`));
      });
    } else {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete target[name];
      removed.push(here);
    }
  }
  return removed;
}

const module: NuxtModule<ModuleOptions> =defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@shooteger/nuxt-stripe",
    version,
    configKey: "stripe",
    compatibility: {
      nuxt: ">=3.21.0 <5",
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

    // The public runtime config is sent to every visitor: refuse to build with a secret key anywhere
    // in it, not only in `publishableKey` (e.g. the `key` field of v1 and @unlok-co/nuxt-stripe)
    const secretPath = findSecret(clientConfig);
    if (secretPath !== undefined) {
      throw new Error(`[@shooteger/nuxt-stripe] \`stripe.client.${secretPath}\` (\`runtimeConfig.public.stripe.${secretPath}\`) is a secret key (sk_... / rk_... / whsec_...). It would be exposed to the browser. Only your publishable key (pk_...) belongs there, as \`publishableKey\`. Put the secret key in \`stripe.server.secretKey\` or NUXT_STRIPE_SECRET_KEY.`);
    }

    // Runtime config is serialized as JSON into the server bundle: functions vanish and class
    // instances (httpClient, httpAgent, ...) turn into plain objects that break the Stripe client
    // on its first request. Remove them here, so what the warning says is what happens.
    const dropped = serverConfig.options ? stripUnserializable(serverConfig.options as Record<string, unknown>, "") : [];
    if (dropped.length) {
      logger.warn(`\`stripe.server.options\` contains values that cannot be passed through the runtime config and are dropped: ${dropped.join(", ")}. Create the Stripe client yourself (\`new Stripe(key, options)\`) if you need them.`);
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

    // Not through the `imports:dirs` hook: Nuxt skips that one with `imports: { scan: false }`
    addImports([
      { name: "useClientStripe", from: resolve(runtimeDir, "composables/useClientStripe") },
    ]);

    // Registered on nuxt.options.alias (not only in Nitro) so the alias also lands in every
    // generated tsconfig — Nuxt 4's app tsconfig type-checks server routes for typed $fetch.
    nuxt.options.alias["#stripe/server"] = resolve(runtimeDir, "server/services");

    addServerImports([
      { name: "useServerStripe", from: resolve(runtimeDir, "server/services/useServerStripe") },
    ]);

    // Covers what the check above cannot see: a secret key in NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
    addServerPlugin(resolve(runtimeDir, "server/plugins/publishableKeyGuard"));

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
