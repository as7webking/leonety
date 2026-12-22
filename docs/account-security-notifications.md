# Account security notifications

Review and apply `20261222130000.sql` only after `20261222120000.sql` in an
isolated Supabase project first. This migration adds triggers on Auth tables;
verify the deployed Auth schema and permissions and test sign-in, email change,
password reset and identity linking before approving any production rollout.
Recovery notifications require a case with a verified target user ID. No case
description or review evidence is included. An unlinked request cannot notify
the existing account.

Schedule an authenticated GET to `/api/cron/account-security-notifications`
with `Authorization: Bearer <CRON_SECRET>` at a regular interval. Configure
`SUPABASE_SERVICE_ROLE_KEY` and the existing server-side Resend settings
(`EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`, `NEXT_PUBLIC_SITE_URL`).
Provider acceptance is not proof of inbox delivery. Failed sends retry up to
five times; monitor undelivered rows and exhausted attempts. Resend receives a
stable idempotency key; provider retention limits still apply. Review retention
and access to recipient addresses before rollout.

For isolated local Mailpit only, set `LEONETY_DEPLOYMENT_ENV=local`,
`SECURITY_MAILPIT=true` and `SECURITY_MAILPIT_URL=http://127.0.0.1:55324` when
running the development server. Use synthetic addresses and a local Supabase
instance. Invoke the cron route with the local cron secret and inspect Mailpit.
Do not enable this transport in production. Supabase Auth confirmation emails
remain separate from these security alerts.

Session revocations and MFA changes are not captured: no authoritative event
source is configured here. Add a verified Auth audit event integration before
claiming coverage. Email locale uses Auth metadata if present, otherwise English.
