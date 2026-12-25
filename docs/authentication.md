# RecipeGetter authentication

Sprint 7H adds optional email accounts on iOS, Android and web. On first launch the app opens Home as a guest. Use the gear on Home to open Settings, sign in or create an account. There are still three tabs.

**Every kitchen is local to this installation or browser profile.** Signing in on a second device opens a separate kitchen. Signing out keeps the account database on this device. Clearing site data or losing the device can lose recipes. There is no guest import, cloud database, sync worker or upload in this sprint.

## Project setup

1. Use the Node release in `.nvmrc` and run `npm ci`. The installed Expo SDK includes the native dependencies for URL handling, cryptography and protected storage. Rebuild an existing development client after adding native modules.
2. Use [.env.example](../.env.example) as a guide. Set `EXPO_PUBLIC_SUPABASE_URL` to the HTTPS project origin and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the project's publishable key in the ignored `.env.local`. Restart Metro after changing settings. Re-export web or rebuild a deployed app to change bundled values.
3. In **Supabase Dashboard → Authentication → Providers → Email**, enable email and password, new registrations and **Confirm email**. Match the app's minimum of eight characters or set a stronger server policy. The server enforces its own policy even for requests outside the app.
4. In **Authentication → URL Configuration**, set **Site URL** to your production web origin and add the exact callback addresses you use from the table below. Use separate projects for production and development where possible. Avoid production wildcards. See [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
5. In **Authentication → Email**, check both the confirmation and password reset templates. Keep the standard `{{ .ConfirmationURL }}` link so Supabase verifies the email and redirects with a one-time code. A hardcoded Site URL or a link containing raw session tokens bypasses the required flow. See [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates).
6. Configure a sender, a verified domain and custom SMTP in the dashboard before inviting household users. The built-in mail service is restricted to project team addresses and has a low rate limit. Check delivery limits, link expiry, spam filtering and provider link tracking. Disable email link rewriting. Keep SMTP credentials exclusively with the provider and Supabase. See [Supabase SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp).

### Redirect allowlist

| Target | Example address |
| --- | --- |
| Installed iOS or Android app with the configured scheme | `recipegetter://auth/callback` |
| Local Expo web | `http://localhost:8081/auth/callback` |
| Hosted web | `https://your-app.example/auth/callback` |
| Expo Go development only | `exp://192.168.1.10:8081/--/auth/callback` |

Replace the web host, development LAN address, scheme and port with the ones used by that installation. The app uses Expo Linking to generate the address. Expo Go addresses can change when switching networks or tunnels. Use a development build with the app scheme for release rehearsals. Serve hosted web over HTTPS. Rewrite direct visits to `/auth/callback` to the app's `index.html` while preserving the query string. Keep the cross-origin isolation headers required by Expo SQLite, as in [metro.config.js](../metro.config.js).

## Sessions and local ownership

- The [client factory](../src/auth/client.ts) creates a persistent Supabase client for password sign-in and an isolated Auth client for email flows. The [provider](../src/components/auth/AccountProvider.tsx) owns their lifetime. Screens get an email, a local identity and account operations. They never receive a session token. Missing or invalid configuration or unavailable protected storage leaves guest access usable.
- The persistent client owns token refresh. Native app state starts and stops refresh in the foreground and background. The SDK handles web visibility. [Session observation](../src/auth/service.ts) rereads the durable session on Auth events and browser storage changes. Stale reads cannot undo sign-out.
- Native storage uses [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/) with device-only, unlocked Keychain access on iOS and Android Keystore protection on Android. [Chunking](../src/auth/storage.ts) keeps large values below historical per-item limits. A new manifest becomes current after all chunks are written. A crash can leave unreferenced protected chunks. Web uses local storage scoped to the origin, shared by tabs.
- Startup can open a previously signed-in kitchen from its locally trusted cache without waiting for a network request. [Cache checks](../src/auth/session.ts) require a confirmed email, matching project issuer and subject, and intact session fields. These checks detect inconsistent records. They do not verify JWT signatures or grant remote permissions. Only Supabase authenticates sign-in and refresh. Expired access tokens can identify an offline kitchen while refresh is pending. A temporary network failure can yield an empty initial SDK event even though the stored session remains. The app retains that kitchen until the SDK removes the session or the user signs out. A disconnected device cannot observe immediate remote revocation.
- Local sign-out clears the session on this device and requests revocation of this session at Supabase. Offline revocation may fail. Other devices keep their own sessions. Sign back in online to reopen the kitchen.
- A guest always uses `recipe-getter.db`. An account uses a stable [opaque filename](../src/database/accountFile.ts) derived from the project origin and user UUID. Changing the project origin selects a different namespace. [Sprint 7G initialization](../src/database/migrations.ts) checks the immutable owner binding on every open. A mismatch cannot rebind or erase a file. Switching profiles remounts SQLiteProvider, demo state and navigation together, releasing the previous Home ranker, previews and drafts. Demo data remains in memory. Account changes can enter the existing local outbox, which has no sender.

### Confirmation and recovery

The app uses [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow). Open the most recent email on the **same device and browser profile or app installation** that requested it. Requesting a new link replaces the previous verifier. Native builds use Expo Crypto for secure random values and SHA-256 when Hermes lacks Web Crypto. The app declines to initiate email flows without those operations.

[Native routing](../src/app/+native-intent.tsx) and [web startup](../src/auth/webCallback.ts) accept a single code on the exact callback address and remove it before navigation. Supabase must successfully exchange the code with the local verifier. No token fragment, URL-supplied recovery flag or return destination is trusted. Links cannot switch an already open account.

The email client persists only the current PKCE verifier. Its session stays in memory, separate from the kitchen client. Confirmation leads to explicit sign-in. A reset requires the SDK's password recovery event during the exchange and an unexpired recovery session. Completing or leaving recovery discards that access. Closing the app or refreshing the page during reset requires a fresh email. After reset, sign in with the new password.

## Security and manual verification

Public Expo variables are visible in bundles. Never put private keys, service-role credentials or mail passwords in them. Keep passwords only in the active form and send them over TLS to Supabase. Avoid logging callback URLs, request bodies, sessions and raw Auth errors. Configure hosting and analytics to exclude callback query strings, use a restrictive referrer policy and limit scripts on the web origin. Browser storage is readable by scripts on that origin. Local SQLite files are ordinary app data. Use a device lock and avoid shared browser profiles.

Automated tests in [tests/auth](../tests/auth) use mocked HTTP with the installed SDK, simulated browser and native storage, mocked Auth events, React Native Testing Library and real Node SQLite files. Run `npm test`, `npm run typecheck`, `npm run lint` and `npx expo export --platform all`. Exports verify bundling. These tests do not create accounts or prove dashboard settings, SMTP, device storage or OS link delivery.

Use test addresses you control for the following manual checks on a development build of each native platform and a web browser.

1. Start as a guest, save a distinctive recipe, select Quick Select and open Settings. Continue as Guest and confirm the guest recipe remains. Repeat without configuration in a separate test build.
2. Register account A. Check short and empty passwords, visibility, rapid taps and an incorrect sign-in. Before confirming, try signing in and resending. Follow the latest email, first with the app closed and later with it running. Verify that a different browser, an expired link and a replay cannot reset a password.
3. Sign in as A and check the email in Settings. Verify the guest recipe is absent. Create a different recipe and restart. Test editing offline, including after access-token expiry. Reconnect and check that refresh keeps the same kitchen. Revoke the test session remotely and check the return to guest after the expired session is rejected.
4. Sign out online and offline, restart and check that guest data survives. Sign in as B, then A. Verify separate recipes, stock, photos, history, selections and recommendations. Load and remove demo data in a development build. Check that no account or guest data enters the demo. Check a second browser tab during sign-out.
5. As a guest, request a password reset. Cancel one attempt and use a fresh link. Check mismatched passwords, save a new password, then verify the old password fails and the new one reopens the same account. Check that direct visits to the callback do not reveal a reset form.
