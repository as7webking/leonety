import type { Metadata } from 'next'
import { KassenbuchDocumentationContent } from './documentation-content'

export const metadata: Metadata = {
  title: 'Buchhaltung DE documentation',
  description: 'The Kassenbuch module in Buchhaltung DE, setup, access and data-retention information.',
  alternates: { canonical: '/docs/kassenbuch-de' },
}

export default function KassenbuchDocumentationPage() {
  return <main><KassenbuchDocumentationContent /></main>
}
