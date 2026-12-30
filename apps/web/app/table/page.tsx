import { redirect } from 'next/navigation';

/** Old style /table?code=X&t=Y: send it on to /table/X, keeping the token for screens already open. */
export default async function OldTablePage({ searchParams }: { searchParams: Promise<{ code?: string; t?: string }> }) {
  const { code, t } = await searchParams;
  if (!code || !/^[A-Z0-9]{4,8}$/i.test(code)) redirect('/');
  redirect(`/table/${code.toUpperCase()}${t ? `?t=${encodeURIComponent(t)}` : ''}`);
}
