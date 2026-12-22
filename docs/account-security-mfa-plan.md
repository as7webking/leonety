# Account security: optional MFA plan

Do not require MFA until the product owner approves a rollout and recovery policy.
Supabase Auth supports TOTP enrollment and challenge verification through `auth.mfa`.
Check the deployed Auth configuration and SDK version in an isolated project first.

1. Add an authenticated enrollment screen using `enroll`, then `challenge` and
   `verify`. Show the QR code only during enrollment; never log the secret.
2. Read `listFactors` and `getAuthenticatorAssuranceLevel` to display real state.
   Require a verified challenge before reporting a factor as active.
3. Offer user-initiated removal with recent identity verification. Define a
   separately approved recovery process for lost factors before rollout.
4. If protected actions later require AAL2, enforce it server-side and in
   applicable RLS policies, not just in navigation. Test AAL1 denial, AAL2
   success, session refresh, removal and cross-user isolation.
5. Test with synthetic accounts and obtain explicit approval before changing
   production Auth settings. Do not invent device or security-event history.

Session revocation in the UI uses Supabase's `others` scope; it is not a device
inventory. Already-issued access tokens can remain valid until expiry.
