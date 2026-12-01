import type { BetterAuthPlugin } from "better-auth";

let cookiePlugin: BetterAuthPlugin | undefined;
let authInitialized = false;

export const configureAuthCookiePlugin = (plugin: BetterAuthPlugin) => {
  if (authInitialized) {
    throw new Error(
      "Install the auth cookie plugin before the first auth request."
    );
  }
  cookiePlugin = plugin;
};

export const getAuthCookiePlugins = () => {
  authInitialized = true;
  return cookiePlugin === undefined ? [] : [cookiePlugin];
};
