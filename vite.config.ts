import { configDefaults, defineConfig } from "vite-plus";

import core from "./tooling/lint/core";
import oxfmt from "./tooling/lint/oxfmt";
import react from "./tooling/lint/react";
import tanstack from "./tooling/lint/tanstack";
import vitest from "./tooling/lint/vitest";

export default defineConfig({
  fmt: {
    ...oxfmt,
    ignorePatterns: [
      ...(oxfmt.ignorePatterns ?? []),
      ".agents/**",
      ".claude/skills/**",
      ".opencode/skills/**",
      ".scratch/**",
      "**/.sst/**",
      "sst-env.d.ts",
      "routeTree.gen.ts",
      "plans/**",
    ],
    sortTailwindcss: {
      functions: ["clsx", "cn", "twMerge"],
      stylesheet: "packages/ui/src/styles.css",
    },
  },
  lint: {
    extends: [core, react, tanstack, vitest],
    ignorePatterns: [
      ...(core.ignorePatterns ?? []),
      ".agents/**",
      ".claude/skills/**",
      ".opencode/skills/**",
      ".scratch/**",
      "**/.sst/**",
      "sst-env.d.ts",
      "routeTree.gen.ts",
      "sst.config.ts",
      "sst.local.config.ts",
      "tooling/lint/**",
      "vite.config.ts",
    ],
    jsPlugins: [
      { name: "react-doctor", specifier: "oxlint-plugin-react-doctor" },
      { name: "shadcn", specifier: "@shadcn/lint" },
      { name: "sonarjs", specifier: "eslint-plugin-sonarjs" },
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
    ],
    settings: {
      shadcn: {
        // Shared components live in packages/ui and are imported by package name.
        ui: "@quieter/ui",
      },
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        // Native style props reference StyleSheet variables declared after the component.
        files: ["apps/mobile/src/**/*.tsx", "packages/ui/native/**/*.tsx"],
        rules: {
          "eslint/no-use-before-define": ["error", { variables: false }],
          "shadcn/no-inline-styles": "off",
        },
      },
      {
        files: ["apps/desktop/src/renderer/router.tsx"],
        rules: { "sort-keys": "off" },
      },
      {
        files: ["**/*.test.{ts,tsx}"],
        plugins: ["vitest"],
        rules: {
          "vitest/max-expects": "off",
          "unicorn/text-encoding-identifier-case": "off",
        },
      },
      {
        // Linear control flow reads better than artificial helper extraction;
        // the complexity gate pushed code into worse shapes to satisfy a number.
        files: ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"],
        rules: {
          complexity: "off",
          "typescript/prefer-nullish-coalescing": [
            "error",
            { ignorePrimitives: { string: true } },
          ],
          // Empty, null, and undefined strings all mean "absent" at these guards.
          "typescript/strict-boolean-expressions": [
            "error",
            { allowNullableString: true },
          ],
        },
      },
      {
        files: [
          "apps/site/src/router.tsx",
          "apps/web/src/router.tsx",
          "apps/web/src/types/posthog.d.ts",
          "apps/desktop/src/renderer/*.d.ts",
          "apps/desktop/src/renderer/router.tsx",
          "packages/app/src/router-contract.d.ts",
          "packages/app/src/types/posthog.d.ts",
        ],
        rules: {
          // These declarations augment existing module/global types and must merge.
          "typescript/consistent-type-definitions": "off",
        },
      },
      {
        files: [
          "apps/**/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/**/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
        ],
        rules: {
          "node/no-sync": "error",
        },
      },
      {
        files: [
          "apps/web/src/routes/api/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/mail/src/**/*.ts",
          "packages/orpc-client/src/client.ts",
          "packages/orpc/src/context.ts",
          "packages/orpc/src/routers/**/*.ts",
          "packages/orpc/src/server.ts",
        ],
        rules: {
          "typescript/explicit-module-boundary-types": "error",
        },
      },
      {
        files: [
          "apps/web/vite.config.ts",
          "packages/aws/scripts/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/billing/scripts/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/database/scripts/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/env/scripts/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "scripts/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "sst.config.ts",
        ],
        rules: {
          "node/no-process-env": "off",
        },
      },
      {
        files: [
          "apps/**/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "packages/**/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
        ],
        rules: {
          "node/no-process-env": "error",
        },
      },
      {
        files: ["packages/env/src/**"],
        rules: {
          "node/no-process-env": "off",
        },
      },
      {
        files: [
          "apps/web/src/features/mailbox/components/mailbox-workspace/use-mailbox-messages.ts",
          "packages/app/src/features/mailbox/components/mailbox-workspace/use-mailbox-messages.ts",
          "packages/env/src/local-doctor.ts",
        ],
        rules: {
          "node/no-sync": "off",
        },
      },
      {
        files: [
          "apps/web/src/features/message-thread/domain/mail-html.test.ts",
          "packages/app/src/features/message-thread/domain/mail-html.test.ts",
          "apps/web/src/lib/site-password.server.ts",
          "packages/app/src/lib/site-password.server.ts",
          "packages/env/src/sst-secrets.ts",
          "packages/mail/tests/message-content.test.ts",
        ],
        rules: {
          "sonarjs/no-hardcoded-passwords": "off",
        },
      },
      {
        files: [
          "apps/web/src/routes/_app/auth.tsx",
          "apps/web/src/routes/_app/settings.tsx",
          "apps/web/src/routes/_app/site-password.tsx",
          "packages/app/src/route-search.ts",
        ],
        rules: {
          // Zod's schema fallback method is named catch(), but it is not a promise chain.
          "promise/prefer-await-to-then": "off",
        },
      },
      {
        // TanStack route modules intentionally declare the route before the
        // component and helper implementations they reference.
        files: [
          "apps/site/src/routes/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "apps/web/src/routes/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
          "apps/desktop/src/renderer/router.tsx",
        ],
        rules: {
          "eslint/func-style": "off",
          "eslint/no-use-before-define": "off",
          "react/function-component-definition": "off",
          "typescript/only-throw-error": "off",
        },
      },
      {
        // These modules contain intentionally ordered hook/cache closures and
        // request bootstrap helpers whose declarations are kept with their
        // consuming flow.
        files: [
          "apps/web/src/features/message-search/components/message-list-search/use-message-list-search-controller.ts",
          "packages/app/src/features/message-search/components/message-list-search/use-message-list-search-controller.ts",
          "apps/web/src/features/settings/components/settings-overview-panel.tsx",
          "packages/app/src/features/settings/components/settings-overview-panel.tsx",
          "apps/web/src/lib/mail/inbox-query/actions.ts",
          "packages/app/src/lib/mail/inbox-query/actions.ts",
          "apps/web/src/lib/mail/inbox-query/data.ts",
          "packages/app/src/lib/mail/inbox-query/data.ts",
          "apps/web/src/start.ts",
        ],
        rules: {
          "eslint/no-use-before-define": "off",
          "node/callback-return": "off",
        },
      },
      {
        // These effects own imperative canvas/DOM lifecycles. Their cleanup
        // branches intentionally return a disposer while setup can stop early.
        files: [
          "apps/web/src/components/atmospheric-background.tsx",
          "packages/app/src/components/atmospheric-background.tsx",
          "apps/web/src/components/auth-visual.tsx",
          "packages/app/src/components/auth-visual.tsx",
          "apps/web/src/components/workspace-dither-background.tsx",
          "packages/app/src/components/workspace-dither-background.tsx",
          "apps/web/src/features/chat/components/chat-transcript.tsx",
          "packages/app/src/features/chat/components/chat-transcript.tsx",
          "apps/web/src/features/message-thread/components/message-body.tsx",
          "packages/app/src/features/message-thread/components/message-body.tsx",
          "apps/web/src/features/message-thread/components/message-view.tsx",
          "packages/app/src/features/message-thread/components/message-view.tsx",
          "apps/web/src/features/navigation/components/sidebar-label-nav.tsx",
          "packages/app/src/features/navigation/components/sidebar-label-nav.tsx",
        ],
        rules: {
          "typescript/consistent-return": "off",
          "unicorn/no-useless-undefined": "off",
        },
      },
      {
        // React Compiler cannot model these imperative refs and animation
        // lifecycles, which are deliberately kept outside render semantics.
        files: [
          "apps/web/src/components/atmospheric-background.tsx",
          "packages/app/src/components/atmospheric-background.tsx",
          "apps/web/src/components/workspace-dither-background.tsx",
          "packages/app/src/components/workspace-dither-background.tsx",
          "apps/web/src/features/chat/components/chat-transcript.tsx",
          "packages/app/src/features/chat/components/chat-transcript.tsx",
          "apps/web/src/features/compose/components/compose-workspace.tsx",
          "packages/app/src/features/compose/components/compose-workspace.tsx",
          "apps/web/src/features/navigation/components/mailbox-switcher.tsx",
          "packages/app/src/features/navigation/components/mailbox-switcher.tsx",
          "apps/web/src/features/navigation/components/sidebar-surfaces.tsx",
          "packages/app/src/features/navigation/components/sidebar-surfaces.tsx",
          "apps/web/src/features/mailbox/components/mailbox-workspace.tsx",
          "packages/app/src/features/mailbox/components/mailbox-workspace.tsx",
        ],
        rules: {},
      },
      {
        // React 19's ReactNode includes promise-capable render children; this
        // map callback renders them and does not perform asynchronous work.
        files: [
          "apps/web/src/features/navigation/components/mailbox-switcher.tsx",
          "packages/app/src/features/navigation/components/mailbox-switcher.tsx",
        ],
        rules: {
          "typescript/promise-function-async": "off",
        },
      },
      {
        // This validator intentionally uses explicit undefined returns for
        // invalid input, matching its string-or-undefined contract.
        files: [
          "apps/web/src/lib/return-to.ts",
          "packages/app/src/lib/return-to.ts",
        ],
        rules: {
          "unicorn/no-useless-undefined": "off",
        },
      },
      {
        // These containers only delegate pointer-hover cleanup or keyboard
        // navigation to their child controls; they are not themselves actions.
        files: [
          "apps/web/src/features/navigation/components/sidebar-mailbox-nav.tsx",
          "packages/app/src/features/navigation/components/sidebar-mailbox-nav.tsx",
          "apps/web/src/features/navigation/components/mail-sidebar.tsx",
          "packages/app/src/features/navigation/components/mail-sidebar.tsx",
        ],
        rules: {
          "jsx-a11y/no-noninteractive-element-interactions": "off",
        },
      },
      {
        // The mailbox switcher delegates arrow-key navigation from its scroll
        // container to mailbox buttons and its hover rows own pointer state.
        files: [
          "apps/web/src/features/navigation/components/mailbox-switcher.tsx",
          "packages/app/src/features/navigation/components/mailbox-switcher.tsx",
        ],
        rules: {
          "eslint/class-methods-use-this": "off",
          "jsx-a11y/no-noninteractive-element-interactions": "off",
          "jsx-a11y/no-static-element-interactions": "off",
          // This handler stays beside the dropdown's keyboard behavior while
          // depending only on the delegated DOM event itself.
          "unicorn/consistent-function-scoping": "off",
        },
      },
      {
        // These are required browser/domain boundary implementations: the
        // terms cookie predates Cookie Store support, and the test fixture
        // verifies javascript URLs are rejected by the mail parser.
        files: [
          "apps/web/src/features/message-thread/domain/mail-html.test.ts",
          "packages/app/src/features/message-thread/domain/mail-html.test.ts",
        ],
        rules: {
          "eslint/no-script-url": "off",
          "unicorn/no-document-cookie": "off",
        },
      },
      {
        // React.Children.toArray intentionally normalizes opaque children for
        // the slot signature before the transition state is reconciled.
        files: [
          "apps/web/src/components/vertical-slot.tsx",
          "packages/app/src/components/vertical-slot.tsx",
        ],
        rules: {
          "react/no-react-children": "off",
        },
      },

      {
        // The token field is an ARIA combobox over a contenteditable region
        // with an aria-activedescendant listbox. Neither select nor datalist
        // can express inline tokens, so the roles must stay explicit.
        files: ["packages/ui/src/components/ui/token-field.tsx"],
        rules: {
          "jsx-a11y/prefer-tag-over-role": "off",
        },
      },
      {
        // The shared Input is associated through htmlFor/aria-labelledby, but
        // this rule cannot resolve that relationship through the wrapper.
        files: [
          "apps/web/src/features/compose/components/template-workspace.tsx",
          "packages/app/src/features/compose/components/template-workspace.tsx",
        ],
        rules: {
          "jsx-a11y/control-has-associated-label": "off",
        },
      },
      {
        // These APIs are callback-based by design: browser subscriptions and
        // Sentry's scope/configuration hooks do not expose awaitable variants.
        files: [
          "apps/web/src/lib/preview-personas.ts",
          "packages/app/src/lib/preview-personas.ts",
          "apps/web/src/lib/server-error-reporting.ts",
          "packages/app/src/lib/server-error-reporting.ts",
          "apps/web/src/features/ai/domain/default-chat-model-setting.ts",
          "packages/app/src/features/ai/domain/default-chat-model-setting.ts",
          "packages/aws/src/sentry.ts",
          "packages/cloudflare/src/worker-utils.ts",
        ],
        rules: {
          "node/callback-return": "off",
          "promise/prefer-await-to-callbacks": "off",
        },
      },
      {
        // These cache/query helpers intentionally return undefined for a
        // missing result or JSON-replacer omission.
        files: [
          "apps/web/src/lib/query-persister.ts",
          "packages/app/src/lib/query-persister.ts",
          "apps/web/src/lib/mail/inbox-query/data.ts",
          "packages/app/src/lib/mail/inbox-query/data.ts",
          "apps/web/src/lib/mail/inbox-query/query-cache.ts",
          "packages/app/src/lib/mail/inbox-query/query-cache.ts",
        ],
        rules: {
          "unicorn/no-useless-undefined": "off",
        },
      },
      {
        // TanStack's persister bridge still requires the deprecated direction
        // field in its query context type while page params are adapted.
        files: [
          "apps/web/src/lib/mail/inbox-query/sync.ts",
          "packages/app/src/lib/mail/inbox-query/sync.ts",
        ],
        rules: {
          "typescript/no-deprecated": "off",
        },
      },
      {
        // React 19 permits promise-capable ReactNode children, but these are
        // synchronous client components and must not become async components.
        files: [
          "apps/web/src/components/telemetry-provider.tsx",
          "packages/app/src/components/telemetry-provider.tsx",
          "apps/web/src/features/message-thread/components/message-actions.tsx",
          "packages/app/src/features/message-thread/components/message-actions.tsx",
        ],
        rules: {
          "typescript/promise-function-async": "off",
        },
      },
      {
        // Base UI menu items intentionally expose onSelect; this file also
        // passes the domain label-update callback through a dialog boundary.
        files: [
          "apps/web/src/features/message-thread/components/message-actions.tsx",
          "packages/app/src/features/message-thread/components/message-actions.tsx",
        ],
        rules: {
          "react/jsx-handler-names": "off",
        },
      },
      {
        // Design-system components own their own styling; @shadcn/lint checks
        // how they are used everywhere else.
        files: ["packages/ui/src/components/ui/**"],
        rules: {
          "shadcn/no-arbitrary-values": "off",
          "shadcn/no-restyle": "off",
          "shadcn/require-static-classes": "off",
        },
      },
      {
        // TanStack Router's type inference depends on route property order
        // (validateSearch, ssr, loader, head), which is not alphabetical.
        files: ["apps/web/src/routes/**", "packages/app/types/router.ts"],
        rules: {
          "eslint/sort-keys": "off",
        },
      },
    ],
    rules: {
      // Ordering and bounded concurrency are deliberate choices, not lint failures.
      "eslint/no-await-in-loop": "off",
      "import/no-commonjs": "error",
      "jsx-a11y/no-autofocus": "error",
      "no-console": "error",
      "typescript/consistent-type-definitions": ["error", "type"],
      // Fire-and-forget event handlers need an explicit promise boundary.
      "no-void": "off",
      "react-doctor/no-secrets-in-client-code": "error",
      "react-doctor/query-destructure-result": "error",
      "react-doctor/query-mutation-missing-invalidation": "error",
      "react-doctor/query-no-query-in-effect": "error",
      "react-doctor/query-no-rest-destructuring": "error",
      "react-doctor/query-no-usequery-for-mutation": "error",
      "react-doctor/query-no-void-query-fn": "error",
      "react-doctor/query-stable-query-client": "error",
      "react-doctor/tanstack-start-get-mutation": "error",
      "react-doctor/tanstack-start-loader-parallel-fetch": "error",
      "react-doctor/tanstack-start-missing-head-content": "error",
      "react-doctor/tanstack-start-no-anchor-element": "error",
      "react-doctor/tanstack-start-no-direct-fetch-in-loader": "error",
      "react-doctor/tanstack-start-no-dynamic-server-fn-import": "error",
      "react-doctor/tanstack-start-no-navigate-in-render": "error",
      "react-doctor/tanstack-start-no-secrets-in-loader": "error",
      "react-doctor/tanstack-start-no-use-server-in-handler": "error",
      "react-doctor/tanstack-start-no-useeffect-fetch": "error",
      "react-doctor/tanstack-start-redirect-in-try-catch": "error",
      "react-doctor/tanstack-start-route-property-order": "error",
      "react-doctor/tanstack-start-server-fn-method-order": "error",
      "react-doctor/tanstack-start-server-fn-validate-input": "error",
      "react/no-array-index-key": "error",
      "react/no-unknown-property": "error",
      "shadcn/no-arbitrary-values": ["error", { allow: ["layout"] }],
      "shadcn/no-inline-styles": "error",
      // cn's grammar has no knowledge of the project's custom text and shadow
      // scales, so those classes otherwise read as undeclared color tokens.
      "shadcn/no-raw-colors": [
        "error",
        {
          allow: [
            "text-display-*",
            "text-title-*",
            "text-body",
            "text-body-*",
            "text-caption",
            "text-caption-*",
            "text-micro",
            "text-micro-*",
            "shadow-elevation",
            "shadow-elevation-*",
            "shadow-surface",
            "shadow-inset",
          ],
          message:
            'Use a theme color for "{{className}}". See {{file}} for the declared colors, and add --color-<name> there only if the design calls for a new one.',
        },
      ],
      "shadcn/no-restyle": [
        "error",
        {
          allow: ["layout"],
          // Point agents at the component API and the file that owns it.
          message: {
            spacing:
              "Use a {{component}} size ({{sizes|none defined}}), or margin and gap around it. Add a size in {{file}} only if the design calls for one.",
            default:
              "Use a {{component}} variant or prop ({{variants|none defined}}) instead of overriding its style. See {{file}}.",
          },
        },
      ],
      // home.css supplies plain class selectors outside the Tailwind theme graph.
      "shadcn/no-unknown-classes": ["error", { allow: ["home-*"] }],
      "shadcn/require-static-classes": "error",
      "sonarjs/no-clear-text-protocols": "error",
      "sonarjs/no-hardcoded-passwords": "error",
      "sonarjs/no-hardcoded-secrets": "error",
      "sonarjs/no-ignored-exceptions": "error",
      "unicorn/prefer-ternary": "off",
      "unicorn/no-process-exit": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
      "vitest/no-conditional-in-test": "error",
    },
  },
  staged: {
    "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,jsonc,css,md,mdx}": "vp check --fix",
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      ".agents/**",
      ".claude/skills/**",
      ".opencode/skills/**",
      ".scratch/**",
      "packages/cloudflare/tests/**",
    ],
    setupFiles: ["./vitest.setup.ts"],
  },
});
