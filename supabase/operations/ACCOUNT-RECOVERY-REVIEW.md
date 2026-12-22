# Account recovery: review only

The additive migration prepares private case and append-only event storage.
It does not enable public submissions, grant reviewers access, or change Auth
identities. Do not deploy it without a separate operational and privacy review.

Platform administrators and workspace owners are not recovery reviewers by
default. Provision dedicated reviewer identities through an approved operator
procedure. Separate investigation from approval; require two independent
reviewers for suspected compromise or other high-risk cases.

Verify ownership using independently established evidence and an approved
review policy. A new contact address, invoice number or subscription ID alone
is insufficient. Never collect passwords, tokens, recovery codes or card data.
Record only minimal evidence references, decisions and reviewer identifiers.

Before enabling execution, define retention and expiry periods, contact-email
verification, abuse controls, reviewer MFA, and a transactional approval and
execution protocol with idempotency. Auth administration is external to the
database transaction: reconcile uncertain outcomes before retrying. Preserve
the original Auth UUID, never merge accounts or unlink OAuth identities, and
never recover deleted accounts automatically. Revoke compromised sessions using
supported Auth mechanisms and notify the old address only when safe.

Public responses must be indistinguishable regardless of account existence.
Do not expose case details without verified contact ownership. The schema alone
does not establish identity verification or authorize any recovery.
