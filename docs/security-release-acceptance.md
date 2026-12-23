# Security operations release gate

Decision: BLOCKED pending isolated Auth, database and browser acceptance. Unit
tests and repository migrations are not evidence of deployed configuration.

## Threats and controls

| Threat | Existing control / remaining verification |
| --- | --- |
| Takeover, credential stuffing | Supabase Auth; verify deployed rate limits and investigate CAPTCHA if abuse warrants it. |
| Reset and confirmation abuse | Auth email limits and token validation; test replay, expiry and throttling. |
| Email change abuse | Same-origin endpoint and recent step-up; direct Auth API and secure email change settings still need testing. |
| Enumeration | Use generic reset/recovery responses; verify timing and duplicate-address behavior. |
| OAuth linking | Supabase identity handling; test automatic linking, provider trust and final-method removal. |
| MFA removal | AAL2 check on email endpoint only; native factor APIs and direct data access require separate verification. |
| Recovery abuse, impersonation | Private review schema only; no approved execution or independent approval protocol. Keep disabled. |
| Session theft | Short-lived JWTs and Auth refresh revocation; issued JWTs may remain valid until expiry. |
| Privileged support misuse | Dedicated reviewer table, not workspace roles; verify effective grants and require independent approval. |
| Cross-account and workspace access | RLS and server ownership checks; test with distinct identities and direct REST requests. |
| Token leakage | Never log tokens, OTPs, secrets or recovery evidence; review provider and application logs. |

## Manual configuration

Enable secure email change and email confirmation in Supabase Auth. Review
Site URL and allow only the actual HTTPS application callback and required
reset redirect; reject wildcard production redirects. Configure verified SMTP
sender, delivery monitoring and confirmation/reset templates with Auth's
official confirmation links. Verify Auth rate limits for sign-in, email and
verification endpoints against the deployed plan. Review TOTP enablement only
after AAL2 data-access enforcement and independent recovery policy are tested.
Do not enable privileged recovery execution without approved identity proof,
independent reviewers and idempotent execution reconciliation.

## Operations

For lost email or MFA device, open a restricted review case; a new address is
not ownership proof. For suspected compromise, unauthorized changes, OAuth or
session theft, advise password reset where applicable, review identities and
revoke other sessions using Auth. Never request passwords, OTPs or card data.
For unauthorized recovery requests, reject through authorized review and retain
only minimal audit references. Escalate high-risk cases to a second reviewer;
no self-approval. Do not impersonate users or unlink identities automatically.

Retention periods, evidence access, deletion approvals and audit preservation
require a product/privacy decision. Restrict records to authorized operators;
do not copy them into marketing or analytics. Deletion must be an approved,
documented privileged procedure, not a general application endpoint.

## Release and rollback

Review existing migrations `20261222120000.sql` and `20261222130000.sql` against
actual deployed schema before applying anything. Verify RLS, grants, Auth
trigger compatibility and notification delivery in isolated Supabase first.
Deploy reviewed additive schema before application code; configure protected
notification cron and email provider only after approval. Keep MFA and recovery
execution disabled until direct Auth/REST and independent review tests pass.

New migration `20261223120000.sql` adds a durable five-per-hour limit per
authenticated user for the application email-change endpoint. Deploy it before
the corresponding app code. It does not limit direct Supabase Auth calls;
configure and verify native Auth limits separately. Schedule privileged cleanup
of expired rate-limit windows after approving an operational retention period.
On failure stop delivery and roll back application deployment; preserve audit
and user data. Review trigger removal or schema repair with a DBA; do not drop
tables or rewrite migration history as an automatic rollback.

Production smoke tests require explicit approval and dedicated synthetic
accounts: verify confirmation, reset, revoked refresh, notification and denied
cross-account access. Never perform recovery on customer accounts. UI 2.0 may
continue independently, but security release remains blocked until runtime
evidence and operator approval are recorded.
