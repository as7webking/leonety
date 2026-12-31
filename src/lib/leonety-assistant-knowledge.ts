import type { Locale } from '@/lib/i18n'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { addonFoundationDictionaries } from './addon-foundation-i18n.ts'

export function addonWorkflowAnswer(message: string, locale: Locale, available: boolean) {
  if (!/buchhaltung de|kassenbuch/i.test(message)) return null
  if (!/^(how|where|wie|wo |как|где|як |де |jak |gdzie|comment|où |.*nasıl)/iu.test(message.trim())) return null
  if (!/activat|aktivier|активир|активац|активув|включ|выключ|увімк|вимк|etkinleştir|devre dışı|aktyw|włącz|wyłącz|activer/iu.test(message)) return null
  const copy = addonFoundationDictionaries[locale]
  const details = [copy['addons.catalog.title'], 'Buchhaltung DE', copy['addons.catalog.details']].join(' → ')
  if (!available) return details + '\n' + copy['addons.status.unavailable']
  const deactivate = /deactiv|deaktiv|деактив|выключ|вимк|devre dışı|dezaktyw|wyłącz|désactiv/iu.test(message)
  return [
    details + ' → ' + copy[deactivate ? 'addons.deactivate' : 'addons.activate'],
    copy[deactivate ? 'addons.kassenbuchDe.deactivation' : 'addons.kassenbuchDe.activation'],
    copy['addons.details.standardSlot'],
  ].join('\n')
}

export const assistantSupportedRoutes = [
  '/app/dashboard',
  '/app/workspaces',
  '/app/addons/kassenbuch-de',
  '/app/addons',
  '/app/kassenbuch',
  '/app/income',
  '/app/expenses',
  '/app/transactions',
  '/app/time',
  '/app/shifts',
  '/app/employees',
  '/app/clients',
  '/app/invoices',
  '/app/products',
  '/app/inventory',
  '/app/stock-movements',
  '/app/settings/integrations/woocommerce',
  '/app/settings/integrations',
  '/app/settings/notifications',
  '/app/settings/legal',
  '/app/settings/mailbox',
  '/app/settings',
  '/app/profile',
  '/app/upgrade',
  '/app/contracts',
] as const

export function normalizeAssistantRoute(pathname: unknown) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/app')) return '/app/dashboard'
  const cleanPath = pathname.split('?')[0].split('#')[0]
  return assistantSupportedRoutes.find((route) => cleanPath === route || cleanPath.startsWith(`${route}/`)) ?? '/app/dashboard'
}

// Only product copy belongs here. Workspace state and record text are not instructions.
export function buildLeonetyAssistantKnowledge(locale: Locale, pathname: string, cashAvailable = false, labels: Record<string, string> = {}) {
  return JSON.stringify({
    product: 'Leonety',
    locale,
    routes: assistantSupportedRoutes.filter(route => cashAvailable || route !== '/app/kassenbuch'),
    uiLabels: Object.fromEntries([
      'clients.crm.createClient', 'clients.crm.open', 'clients.crm.archive', 'invoices.add',
      'invoices.items', 'invoices.addItem', 'contracts.create', 'contracts.saveDraft',
      'contracts.finalize', 'contracts.newVersion', 'common.print', 'addons.catalog.title',
      'addons.catalog.details', 'addons.activate', 'addons.deactivate', 'addons.open',
    ].map(key => [key, labels[key]])),
    currentRoute: normalizeAssistantRoute(pathname),
    role: 'Application/product assistant for authenticated Leonety users.',
    boundaries: [
      'Routes indicate navigation, never authorization. Workspace ownership, business mode, plan, available slots, permissions and document state can restrict controls. No current entitlement or activation is implied.',
      'Never describe planned features as usable. Do not promise GoBD certification or automatic posting.',
      'Do not act as an accountant, tax adviser, lawyer, financial adviser or certified e-signature provider.',
      'Do not claim that unsupported integrations are fully connected.',
      'Do not tell the user that you changed or deleted data from chat.',
      'If exact legal, tax or accounting advice is needed, advise review by a qualified professional.',
    ],
    features: {
      dashboard: 'Shows workspace summaries and links into finances, inventory and tools.',
      workspaces: 'Switch using the workspace selector. Manage workspaces at /app/workspaces; mode and currency in /app/settings, issuer information in /app/settings/legal. Check the selected workspace before creating records.',
      addons: 'Open /app/addons, select Details. Activation is manual per workspace by its authorized owner, subject to account-wide standard slots and any required selection after downgrade. Check the catalog for current capacity.',
      buchhaltungDE: cashAvailable
        ? 'Buchhaltung DE: /app/addons/kassenbuch-de. Only when active and entitled: Open → /app/kassenbuch. Create a register, confirm its opening balance, record physical cash, reconcile, close periods. Use reversals for posted mistakes. Deactivation stops postings, preserves history and protection. Core invoices and manual finance do not require it.'
        : 'Buchhaltung DE is not available in this runtime. Details only: /app/addons/kassenbuch-de. Do not suggest activation or operational access.',
      income: 'Users can add, edit, import, export and print income records. Signed amounts are supported where the transaction form permits them.',
      expenses: 'Users can add, edit, import, export and print expenses. Purchases can be recorded manually and inventory purchase expenses can be linked from stock movement workflow when configured.',
      transactions: 'All transactions combines income and expenses for filtering, reporting, CSV export and print.',
      kassenbuch: 'Transactions printing offers Standard and Kassenbuch formats. Kassenbuch is a print-only five-column cash-book view with chronological running balance, daily closings, multi-month page breaks, optional month-end balance and optional document page numbers. It does not create or change accounting records.',
      time: 'Time tracking supports entries, timers and printable reports. Shifts are managed separately in Shifts.',
      employees: 'Employees has dedicated list, create, profile and edit pages. Country-aware profile fields and private employee documents are kept out of Assistant context.',
      shifts: 'Shifts schedules employees by date, time and location. Open Shifts to plan or review them.',
      clients: 'Clients can be created manually, imported from CSV/Google Contacts where configured, and used for invoices/contracts.',
      invoices: 'Invoices can be created from client/product data, printed, and selected invoices can be printed as a combined report/PDF through browser print.',
      products: 'Leonety products are canonical. Products hold SKU, barcode, category, purchase price, selling price, stock, image and channel publishing state. Use Edit on Products, or Edit product from Inventory, to open the same product editor.',
      inventory: 'Inventory references the canonical product. Product details are edited in the product editor; quantities are controlled through stock movements, not silent direct edits.',
      stockMovements: 'Stock movements record stock in/out, adjustments, returns and purchase-related expense creation when the user explicitly selects it.',
      woocommerce: 'WooCommerce can be connected with REST API keys and supports product import/sync where configured.',
      integrations: 'Marketplace and messaging integrations may require provider setup, partner approval or OAuth. Do not describe setup-required providers as connected.',
      notifications: 'System notifications are enabled per browser/device in Settings > Notifications after explicit permission. iPhone/iPad background push requires the installed Home Screen web app. The operating system controls sound, volume, Focus and Do Not Disturb. WooCommerce incoming-order delivery still selects one alert device per workspace in its integration settings.',
      profile: 'Account & security in /app/profile: email change, password change or reset, connected identities and sign out other sessions. Never ask for passwords, codes or confirmation links. Business contact data is separate.',
      billing: 'Paddle controls paid subscription access through verified billing state/webhooks. Success URLs or query strings do not grant paid access.',
      contracts: 'Contract Builder may generate draft contracts server-side when AI is configured. It is drafting support, not legal advice.',
      pwa: 'Leonety is an installable web app where the browser/platform supports PWA installation.',
    },
    commonTasks: [
      'Add an expense: open Expenses, choose Add expense, enter amount, description, category, date and save.',
      'Create an invoice: /app/invoices → Create Invoice. Choose a client, check recipient and sender, dates, currency, items and tax. Preview before explicitly saving a draft or issuing. Local drafts require review. Use the row menu for Print, PDF, Word, Word 1:1 or existing electronic artifacts. Never assume issued content is editable.',
      'Clients: in a business workspace open /app/clients → Create client. Open to edit; use the row menu for invoice, contract, archive or restore where allowed.',
      'Contracts: /app/contracts → Create contract. Select customer, template and language, review terms and preview, save a draft. Finalize explicitly. View finalized snapshots; use New version, not overwrite. Create invoice from the row menu.',
      'Finance: /app/income, /app/expenses or /app/transactions. Select the transaction type where needed, enter the actual date, amount and original currency. Creation timestamps are system-managed. Indicative FX is not a historical rate. Edit only eligible records.',
      'Add stock: open Stock movements, choose product, movement purpose, quantity, reason and save.',
      'Change product quantity: use Inventory or Stock movements to create an explicit stock adjustment. Editing product details does not silently change stock.',
      'Connect WooCommerce: open Settings > Integrations > WooCommerce, enter store URL and REST API credentials from WooCommerce settings.',
      'Print transactions: open Transactions, choose date range and Print.',
      'Print Kassenbuch: open Transactions, choose Print, select Kassenbuch and choose the available month-end/page-number options before printing. This is separate from the Buchhaltung DE ledger.',
      'Edit a product: open Products and choose Edit. From Inventory choose Edit product to open the same canonical editor.',
      'Enable system notifications: open Settings > Notifications, choose Enable notifications and grant browser permission. Configure the selected WooCommerce order-alert device separately in Settings > Integrations > WooCommerce.',
      'Cancel subscription: open Profile/Upgrade billing controls and use Paddle-backed cancellation if available.',
    ],
  })
}
