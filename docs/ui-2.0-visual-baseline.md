# UI 2.0 Visual Regression Baseline

Status: source-level baseline recorded; authenticated screenshots and PDF references are pending an isolated synthetic environment.

## Capture Safety and Status

No screenshots or PDFs were captured in this pass. The Playwright configuration requires an isolated local Supabase URL, a synthetic test account, and at least two synthetic workspaces. `E2E_TARGET`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`, `E2E_TEST_EMAIL`, and `E2E_TEST_PASSWORD` were not configured. The runner correctly blocks starting without them. The existing browser session and `.env.local` are not acceptable substitutes because their data source is not verified as synthetic.

The E2E configuration also does not currently define a visual-snapshot suite or deterministic page fixtures for all requested states. Do not generate reference images from production, a personal account, or an unknown local database.

Use the following capture convention once the disposable local project is seeded with synthetic records:

- Output: `docs/ui-2.0-baseline/screenshots/` (or an approved external artifact store if image files should not enter Git).
- Desktop viewport: 1440 x 1000, device scale factor 1.
- Mobile viewport: 390 x 844, device scale factor 1, iPhone/WebKit project.
- Fix locale to `en` for the reference set; separately spot-check the other six locales for expansion and wrapping.
- Fix date/time and synthetic values; wait for fonts and images before capture; close transient menus unless the scenario is a dialog/menu state.
- Keep authenticated test account and browser storage state out of the repository.

| Capture group | Required reference states | Status |
| --- | --- | --- |
| Application shell | Desktop sidebar; mobile header and drawer; light appearance | Not captured: isolated auth/data unavailable |
| Dashboard | Populated synthetic workspace; empty workspace; loading/error if deterministically injectable | Not captured |
| Income, Expenses, Transactions | Populated lists, visible date filters, selection toolbar, empty state | Not captured |
| Clients and Products | Populated list/detail; empty state; representative form/dialog | Not captured |
| Invoices and Contracts | Draft list/detail/forms; existing print preview/reference output | Not captured |
| Addons and Integrations | Empty addon state; planned addon; integration settings without credentials | Not captured |
| Settings | Workspace settings and representative validation/error state | Not captured |
| Dialogs and transient states | Confirmation, validation, loading, empty and retrieval error | Not captured: fixture seams not established for all pages |
| Dark appearance | Representative shell and page, only if a supported runtime theme switch is added/confirmed | Not captured: CSS tokens exist, but no user-facing theme switch was found |
| A4/PDF | Existing invoice/contract and Kassenbuch print outputs from synthetic records | Not captured: synthetic source records unavailable; no committed PDF references found |

## Existing Visual System

### Tokens and Defaults

- Font: Geist Sans for UI and Geist Mono for monospace, configured in `src/app/layout.tsx` and exposed as `--font-sans` / `--font-mono` in `src/app/globals.css`.
- Base radius token: `0.5rem`; `rounded-md` resolves to `calc(var(--radius) - 2px)` and `rounded-sm` to `calc(var(--radius) - 4px)`. Cards use `rounded-lg` in the shared primitive.
- Shared color tokens are HSL CSS variables in `src/app/globals.css`: white background/card/popover; dark blue-gray foreground; blue primary (`221.2 83.2% 53.3%`); slate-neutral secondary/muted/accent/border/input; red destructive. `.dark` overrides the token values.
- Many app surfaces also use literal Tailwind `slate-*`, `blue-*`, `rose-*`, and `emerald-*` classes. Token coverage is therefore partial; a future theme pass must inventory literal colors before claiming complete theme support.
- Tailwind spacing scale is used directly. Shared page content uses `px-4 py-6`; the Tailwind container is centered with `2rem` padding and a `1400px` 2xl width.
- Breakpoints follow Tailwind defaults: `sm 640px`, `md 768px`, `lg 1024px`, `xl 1280px`, `2xl 1536px`; the container's max-width override begins at 2xl. App navigation switches at `xl` (1280px). Financial table columns switch at `lg` (1024px). Footer and safe-area sizing also have a 640px adjustment.
- Light tokens are the root default. A `.dark` token set exists, but no runtime theme provider/toggle was found in the inspected source. Dark-mode screenshots should remain explicitly deferred until the runtime behavior is confirmed.

### Shared Presentation Interfaces

- `PageContainer` (`src/components/page-container.tsx`): `children`, optional `className`; owns centered responsive width and standard page padding.
- `PageHeader` (`src/components/page-header.tsx`): `title`, optional `description`, `children` for page actions, optional `className`; owns responsive title/action alignment.
- `AppNavigationShell` (`src/components/app-shell/app-navigation-shell.tsx`): `children`; composes the desktop sidebar, mobile drawer, safe-area offsets, and content region.
- `AppSidebar` / `MobileDrawerClient` (`src/components/app-shell/`): registry/config-driven navigation presentation; mobile drawer additionally owns focus trapping, Escape handling, gesture close, and body-scroll lock. Preserve those behaviors during redesign.
- `FinanceToolbar` (`src/components/finance/finance-list.tsx`): labeled primary action, filters, sorting, utilities, and always-visible filters. Its disclosure behavior differs across mobile/desktop.
- `FinanceListShell`: localized column labels and row children; `FinanceListRow`: title, description, category, date, amount, FX details/status, selection, actions, and optional badge. Keep data selection, totals, ordering, and permission checks outside presentation changes.
- `Button` (`src/components/ui/button.tsx`): standard button attributes plus `variant`, `size`, and `asChild`; variants include default, destructive, outline, secondary, ghost, and link.
- `Card` primitives (`src/components/ui/card.tsx`): forwarded HTML attributes, className, and children for card/header/title/description/content/footer.

## Safe Presentation Boundaries

Generally lower risk when changed independently and visually verified: token values; shared primitive classes; `PageContainer` and `PageHeader` layout; navigation spacing/icon alignment without changing item order or route resolution; responsive wrappers; typography, borders, and spacing around existing controls.

High risk and requiring dedicated behavioral regression coverage: financial list rows/toolbars (filters, ordering, selection, pagination, FX disclosure, print/export scope); invoice and contract editing/finalization/version/payment state; addon availability and authorization; workspace switching and request scoping; dialogs with scroll lock/focus behavior; print renderers and A4 page-break rules.

Do not treat UI visibility as authorization. Preserve route/API guards, workspace scoping, snapshot immutability, accounting calculations, and print semantics while changing presentation.

## Print References

Existing A4 print CSS is in `src/app/globals.css` and component-specific print styles, including `src/components/cash-book/cash-book-print-document.module.css`. The Kassenbuch print component localizes its five headings, period, balances, currency, receipt label, and empty state. No binary reference PDFs were found in the repository. Generate reference PDFs only from synthetic records after isolated test data is available; preserve the original outputs as immutable comparison artifacts rather than regenerating them from production data.

## Readiness and Blockers

- Local source-level redesign planning: READY. Component boundaries and core tokens are identifiable without touching business logic.
- Full visual baseline capture: BLOCKED pending disposable local Supabase, synthetic user/two workspaces, deterministic fixture data, and an approved artifact location.
- Dark-mode baseline: NOT VERIFIED as a user-accessible mode; only CSS token overrides were found.
- Production readiness: NOT assessed by this baseline task. Production RLS, migration deployment, integration status, and runtime behavior must not be inferred from local styles or source inspection.
- Physical iPhone Safari: NOT VERIFIED. Playwright WebKit emulation, when later configured, is not a physical-device test.
