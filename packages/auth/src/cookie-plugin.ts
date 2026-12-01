import type { BetterAuthPlugin } from "better-auth";

let plugins: BetterAuthPlugin[] = [];
let authInitialized = false;

export const configureWebAuthPlugins = (...webPlugins: BetterAuthPlugin[]) => {
  if (authInitialized) {
    throw new Error(
      "Install the web auth plugins before the first auth request."
    );
  }
  plugins = webPlugins;
};

export const getWebAuthPlugins = () => {
  authInitialized = true;
  return plugins;
};
