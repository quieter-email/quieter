import { serverEnv } from "@quieter/env/server";
import type { BetterAuthPlugin } from "better-auth";

let plugins: BetterAuthPlugin[] = [];
let authInitialized = false;
let webPluginRevision = 0;

export const configureWebAuthPlugins = (...webPlugins: BetterAuthPlugin[]) => {
  if (authInitialized && serverEnv.NODE_ENV !== "development") {
    throw new Error(
      "Install the web auth plugins before the first auth request."
    );
  }
  plugins = webPlugins;
  webPluginRevision += 1;
};

export const getWebAuthPlugins = () => {
  authInitialized = true;
  return plugins;
};

export const getWebAuthPluginRevision = () => webPluginRevision;
