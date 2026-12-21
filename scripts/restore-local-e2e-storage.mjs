import { execFileSync } from 'node:child_process'
import { getDisposableProjectId } from './check-local-e2e-db.mjs'

const id = getDisposableProjectId(process.env.E2E_SUPABASE_WORKDIR, process.env.E2E_CONFIRM_DISPOSABLE)
if (id !== 'leonety-e2e-local' || process.env.E2E_RESTORE_EMPTY !== 'YES') {
  throw new Error('Require leonety-e2e-local and E2E_RESTORE_EMPTY=YES')
}
// Bucket definitions and the cash-book restriction come from the corresponding migrations.
const sql = `DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets) OR EXISTS (SELECT 1 FROM storage.objects)
    OR EXISTS (SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION 'Refusing storage bootstrap: local project is not empty';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Storage RLS is required';
  END IF;
END
$guard$;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('cash-book-receipts','cash-book-receipts',false,10485760,ARRAY['application/pdf','image/jpeg','image/png','image/webp']),
  ('incoming-e-invoices','incoming-e-invoices',false,15728640,ARRAY['application/pdf','application/xml','text/xml']),
  ('issued-invoice-artifacts','issued-invoice-artifacts',false,5242880,ARRAY['application/xml']);
CREATE POLICY cash_book_receipts_no_direct_user_access
  ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id <> 'cash-book-receipts') WITH CHECK (bucket_id <> 'cash-book-receipts');
`;
execFileSync('docker', ['exec', '-i', `supabase_db_${id}`, 'psql', '-X', '-U', 'postgres',
  '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-q'],
{ input: sql, stdio: ['pipe', 'pipe', 'pipe'] })
console.log('Local private buckets and cash-book storage restriction created.')
