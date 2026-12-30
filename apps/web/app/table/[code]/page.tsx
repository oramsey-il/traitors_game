import { TableGate } from '@/components/TableGate';

export const metadata = { title: 'Table screen' };

/** /table/CODE: the table PIN unlocks it once per browser. Older links with ?t= still work. */
export default async function TablePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ t?: string }> }) {
  const { code } = await params;
  const { t } = await searchParams;
  return <TableGate code={code.toUpperCase()} legacyToken={t} />;
}
