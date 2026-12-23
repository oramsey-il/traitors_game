import { GameApp } from '@/components/GameApp';

export default async function GamePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <GameApp code={code.toUpperCase()} />;
}
