# Leonety PWA entry acceptance

Keep the manifest URL, id /app, start_url /app and scope / stable. /app uses the same
Supabase proxy and dashboard/onboarding redirects as the site. No display-mode
signal grants access. Do not configure an HTML fallback for navigations.

Only a bare root launch in standalone, minimal-ui, window-controls-overlay or iOS
standalone mode is redirected before paint. Browser fullscreen alone is not proof
of installation. Query strings and fragments are left alone for provider returns
and explicit website links. The website link requests another browsing context;
the OS may still keep it inside an app. Authentication callbacks must stay on the
existing allowlisted origin and path. Do not forward session credentials between
the installed window and a browser.

## Local checks

With the dedicated synthetic account and local ports in e2e/README.md:

    npm run test:e2e:local -- e2e/pwa-entry.spec.ts e2e/pwa-worker.spec.ts --project=chromium-desktop --project=chromium-mobile --project=webkit-iphone

These are browser checks, not installations. The worker test uses a separate
loopback origin because Next development unregisters workers. The refresh test
advances only SDK session expiry metadata; JWTs are not edited.

## Existing installations and rollout

1. Deploy manifest, icons and worker at the same origin and paths. Keep /sw.js
   and /manifest.json revalidatable. The worker replaces old Leonety caches,
   keeps an offline manifest and icons, and never serves app HTML from Cache Storage.
   An offline cold start is not a supported authenticated session.
2. On desktop Chrome and Android, open online, close all app windows and reopen.
   Browser-managed manifest checks and Android WebAPK updates can be delayed.
   Inspect the active worker and manifest before diagnosing a stale install.
3. On iOS/iPadOS test an existing Home Screen icon as well as a fresh one.
   Saved launch addresses and icon metadata may persist; check the actual URL.
   A saved bare / is handled without reinstalling. Do not clear site data or
   remove the app as a routine update: offline drafts and sessions can be lost.
4. On each real device check cold and warm starts, signed out and signed in,
   logout, expired session, legal links, external billing return, email and reset
   links, and approved sandbox OAuth callbacks. Verify no marketing frame on
   startup. Verify normal Safari/Chrome tabs can still visit / and /pricing.
   Do not infer native handoff or MFA acceptance from emulation.

References: [display modes](https://web.dev/learn/pwa/detection),
[manifest updates](https://web.dev/articles/manifest-updates).
