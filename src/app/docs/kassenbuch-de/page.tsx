import type { Metadata } from 'next'
import { KassenbuchDocumentationContent } from './documentation-content'

export const metadata: Metadata = {
  title: 'Kassenbuch DE documentation',
  description: 'Current Kassenbuch DE functionality, setup, access and data-retention information.',
  alternates: { canonical: '/docs/kassenbuch-de' },
}

export default function KassenbuchDocumentationPage() {
  return <KassenbuchDocumentationContent />
}
