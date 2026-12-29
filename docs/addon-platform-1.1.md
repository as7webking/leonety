# Built-in addon contract 1.1

This is a development contract, not an addon release. Extensions ship as reviewed
Leonety code. No marketplace, remote scripts, uploaded packages or independent
updater. A new built-in does not require Buchhaltung DE to be available.

## Registration

Use the existing `src/lib/addons/registry.ts`. Add the stable ID to the typed
`addonIds` tuple and exactly one definition to `builtInAddonRegistry`. Do not
register proposed products. The key must match `^[a-z0-9]+(-[a-z0-9]+)*$` and
fit the API limit of 80 characters. Never recycle it or derive it from a label.

| Existing contract | Integration rule |
| --- | --- |
| id, titleKey, descriptionKey, version, author, category | Localize display copy in en/de/ru/tr/uk/pl/fr using the existing dictionary merge. Keep version metadata independent of availability. Categories: finance, operations, productivity. |
| details | Supply a detailed description, implemented features, activation, deactivation and retention keys. Do not promise unreleased functionality. |
| status, route, defaultEnabled | Start disabled. Available requires a protected operational route. Planned and unavailable entries remain informational. Resolve runtime availability on the server. |
| requiredPermissions | Currently workspace:owner. Verify ownership from the authenticated account, never the request body or sidebar. More roles need server and database authorization work. |
| requiredEntitlements | The capability resolver checks every supplied entitlement. GET/PATCH currently supply no product-specific grants. Nonempty requirements therefore fail closed; add an authoritative resolver before using them. |
| countsTowardActivationLimit | Explicit commercial decision, not a way to bypass permissions. Only available, routed, counted activations consume standard slots. |
| navigation | Optional addons group entry with a local icon (currently boxes). No automatic route creation. Keep subnavigation inside the module. |
| documentationReference, changelogReference | Existing local paths or reviewed HTTPS links, otherwise null. Detailed inline guides and release notes are currently Buchhaltung-specific. |
| dependencies | Registered IDs, not self. Informational only: no automatic installation, enforcement or cycle resolution. Avoid operational dependencies until explicitly designed. |
| Optional settings | No generic settings field. Keep settings within the protected module and workspace; reuse existing persistence where possible. Do not reset on reactivation. |

## Lifecycle and access

1. Use the existing workspace addon context and GET/PATCH /api/addons. Check
   authentication, owner access, runtime registry and account capacity. Never
   accept client-supplied limits or registry lists. The server calls
   set_workspace_addon_activation_with_limit_v1 with registry-derived IDs.
2. The unique key is (company_id, addon_id) in workspace_addon_activations.
   Missing means disabled. Change enabled, never delete to deactivate. The
   workspace_addon_events trigger and workspace_addon_lifecycle view preserve
   transitions; unknown historical timestamps must stay unknown.
3. Standard slots are account-wide: Free/Starter 1, trialing 2, Pro/Business
   unlimited under current plan rules. Two workspaces using the same counted
   addon use two slots. On downgrade, preserve activations and let the owner
   explicitly select eligible workspace/addon pairs via /api/addons/operational-selection.
   An uncounted addon is outside that selection, not outside access checks.
4. Navigation needs enabled, available, canOpen and operational. The navigation
   hook consumes server-derived IDs; refresh on workspace and activation changes.
   Enforce access again on every protected route, API, job, RPC and storage path.
   The tenant boundary is not supplied automatically by registry membership.
5. Deactivation stops new work, including background jobs. Define authorized
   history/export paths separately. Preserve records, audit links, attachments,
   immutable snapshots and numbering. Reactivation reuses existing data.

## Compatibility and release gates

Keep Buchhaltung DE 1.0.0 planned under kassenbuch-de. Preserve /kassenbuch,
/app/addons/kassenbuch-de and /docs/kassenbuch-de. Its local/staging override
is specific to this ID; never reuse it to publish another module.

The activation RPC already serializes account capacity. However, the cash-book
write helper in supabase/migrations/20261205120000.sql counts only kassenbuch-de.
Before two standard products can operate together, reconcile the database
write guard with the server's eligible list using a trusted database-side
source. Test direct RPCs after downgrade, not only navigation. Do not accept
an eligibility list from a browser. No schema change for documentation alone.

For each real extension, run registry, localization, catalog, navigation and
entitlement tests. Verify on isolated Supabase: denied non-owner, unavailable
route, last-slot concurrency, downgrade selection, workspace switch, inactive
writes, retained history and idempotent reactivation. Check mobile, keyboard,
all locales and unchanged core workflows. No placeholders in production.

Suggested sequence: Reporting Pro (read-only projections), Document Center
(private storage and retention), Import Center (review and deduplication),
Mail Center (provider scopes and delivery retries), Automation Center
(authorized jobs, idempotency and cancellation). Keep existing basic reporting,
documents, imports and mail workflows in Core.
