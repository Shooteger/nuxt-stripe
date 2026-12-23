import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  addImports,
  addNitroPlugin,
  addRendererPlugin,
  addServerImports,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  extendViteConfig,
  resolveServerVariant,
  useLogger,
} from "@nuxt/kit";
import type { NuxtModule } from "@nuxt/schema";
import { createDefu } from "defu";
import type Stripe from "stripe";
import type { StripeConstructorOptions } from "@stripe/stripe-js";
import { version } from "../package.json";
import { describeModeMismatch, isWrongSecretKey } from "./runtime/utils/keys.ts";
import { findSecret } from "./runtime/utils/secretKey.ts";

type StripeConfig = ConstructorParameters<typeof Stripe>[1];

export interface ServerStripeOptions {
  secretKey?: string;
  /** @deprecated Name used by v1 and `@unlok-co/nuxt-stripe`. Use `secretKey`. */
  key?: string;
  options?: StripeConfig;
}

export interface ClientStripeOptions {
  publishableKey?: string;
  /** @deprecated Name used by v1 and `@unlok-co/nuxt-stripe`. Use `publishableKey`. */
  key?: string;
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

// Moves the `key` of v1 and @unlok-co/nuxt-stripe to its current name, in place. It is always
// removed: a leftover would be serialized a second time, and Nitro would fill it from the env.
// Returns true when there was one.
function renameLegacyKey(config: unknown, name: "secretKey" | "publishableKey"): boolean {
  if (!isPlainObject(config) || !("key" in config)) return false;
  const { key } = config;
  delete config.key;
  if (!config[name] && typeof key === "string") config[name] = key;
  return true;
}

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

function secretInPublicConfig(...paths: string[]): string {
  return `[@shooteger/nuxt-stripe] ${paths.map(path => `\`${path}\``).join(" / ")} is a secret key (sk_... / rk_... / whsec_...). It would be exposed to the browser. Only your publishable key (pk_...) belongs there, as \`publishableKey\`. Put the secret key in \`stripe.server.secretKey\` or NUXT_STRIPE_SECRET_KEY.`;
}

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@shooteger/nuxt-stripe",
    version,
    configKey: "stripe",
    compatibility: {
      nuxt: "^3.21.0 || ^4.0.0 || ^5.0.0-0",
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
    const privateConfig = nuxt.options.runtimeConfig as Record<string, unknown>;

    // Before the rename below, so the error names the field the secret is really in
    for (const [source, config] of [["stripe.client", options.client], ["runtimeConfig.public.stripe", publicConfig.stripe]] as const) {
      const legacyPath = findSecret((config as { key?: unknown } | undefined)?.key, "key");
      if (legacyPath !== undefined) throw new Error(secretInPublicConfig(`${source}.${legacyPath}`));
    }

    // Each source on its own and before merging, so runtimeConfig still wins over the module options
    const legacyKeys: [source: string, name: "secretKey" | "publishableKey", config: unknown][] = [
      ["stripe.server", "secretKey", options.server],
      ["runtimeConfig.stripe", "secretKey", privateConfig.stripe],
      ["stripe.client", "publishableKey", options.client],
      ["runtimeConfig.public.stripe", "publishableKey", publicConfig.stripe],
    ];
    for (const [source, name, config] of legacyKeys) {
      if (renameLegacyKey(config, name)) {
        const variable = name === "secretKey" ? "NUXT_STRIPE_SECRET_KEY" : "NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY";
        logger.warn(`\`${source}.key\` is now \`${source}.${name}\` (env variable: ${variable}). The old name still works in the config, but will be removed in the next major version.`);
      }
    }

    const clientConfig = mergeConfig(
      (publicConfig.stripe ?? {}) as Partial<ClientStripeOptions>,
      options.client
    ) as ClientStripeOptions;
    publicConfig.stripe = clientConfig;

    const serverConfig = mergeConfig(
      (privateConfig.stripe ?? {}) as Partial<ServerStripeOptions>,
      options.server
    ) as ServerStripeOptions;
    privateConfig.stripe = serverConfig;

    // The public runtime config is sent to every visitor: refuse to build with a secret key anywhere
    // in it, not only in `publishableKey` (e.g. the `key` field of v1 and @unlok-co/nuxt-stripe)
    const secretPath = findSecret(clientConfig);
    if (secretPath !== undefined) {
      throw new Error(secretInPublicConfig(`stripe.client.${secretPath}`, `runtimeConfig.public.stripe.${secretPath}`));
    }

    if (isWrongSecretKey(serverConfig.secretKey)) {
      throw new Error("[@shooteger/nuxt-stripe] `stripe.server.secretKey` (`runtimeConfig.stripe.secretKey`) is a publishable key (pk_...) or a webhook secret (whsec_...). Stripe rejects every request made with it. Put your secret key (sk_... or rk_...) there, or leave it out and set NUXT_STRIPE_SECRET_KEY.");
    }

    // Keys that only exist in the environment of the running server are checked by the guard below
    const mismatch = describeModeMismatch(serverConfig.secretKey, clientConfig.publishableKey);
    if (mismatch) logger.warn(mismatch);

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
      extendViteConfig((config) => {
        const include = ((config.optimizeDeps ??= {}).include ??= []);
        if (!include.includes("@stripe/stripe-js")) include.push("@stripe/stripe-js");
      });
    }

    // Not through the `imports:dirs` hook: Nuxt skips that one with `imports: { scan: false }`
    addImports([
      { name: "useClientStripe", from: resolve(runtimeDir, "composables/useClientStripe") },
    ]);

    // Server files exist twice: `nuxt` imports from nuxt/server (Nuxt 5, Nuxt 4 with Nitro 3),
    // `nitro2` from nitropack/runtime (Nuxt 3, Nuxt 4 by default). Kit picks the one that fits.
    const server = (path: string) => resolve(runtimeDir, "server", path);

    // Registered on nuxt.options.alias (not only in Nitro) so the alias also lands in every
    // generated tsconfig — Nuxt 4's app tsconfig type-checks server routes for typed $fetch.
    const serverEntry = resolveServerVariant({ nuxt: server("services"), nitro2: server("legacy") });
    if (serverEntry) nuxt.options.alias["#stripe/server"] = serverEntry;

    addServerImports([
      {
        name: "useServerStripe",
        from: { nuxt: server("services/useServerStripe"), nitro2: server("legacy/useServerStripe") },
      },
    ]);

    // Covers what the check above cannot see: a secret key in NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.
    // Both registrations are needed:
    // - as a Nitro plugin it stops the server at startup, but @nuxt/kit 4.7 skips Nitro plugins on
    //   Nuxt 5 with nitropack, and a secret key would be rendered into every page
    // - as a renderer plugin it covers every host that renders pages: they answer 500 instead
    const guard = server("plugins/publishableKeyGuard");
    const legacyGuard = server("legacy/publishableKeyGuard");
    addNitroPlugin({ nitro3: guard, nitro2: legacyGuard });
    addRendererPlugin({ nuxt: guard, nitro2: legacyGuard });

    addTypeTemplate({
      filename: "types/nuxt-stripe.d.ts",
      getContents: () => `declare module 'h3' {
  interface H3EventContext {
    /** Per-request Stripe instance cached by useServerStripe() */
    _stripe?: import('stripe').default
  }
}

declare module 'nuxt/schema' {
  interface RequestEventContext {
    /** Per-request Stripe instance cached by useServerStripe() */
    _stripe?: import('stripe').default
  }
}

export {}
`,
    }, { nitro: true, nuxt: true });
  },
});

export default module;

export * from "./types.ts"
