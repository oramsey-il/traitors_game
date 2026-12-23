import { TableScreen } from '@/components/TableScreen';

export const metadata = { title: 'Table screen' };

export default async function TablePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ t?: string }> }) {
  const { code } = await params;
  const { t } = await searchParams;
  return <TableScreen code={code.toUpperCase()} token={t ?? ''} />;
}
