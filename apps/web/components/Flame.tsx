/**
 * Endgame choices: a flame lit green for "End the game", red for "Banish again", and dark until it is turned over.
 * The emoji is recoloured with CSS filters so it glows in the right colour on every device.
 */
export function Flame({ choice, size = 28 }: { choice: 'END' | 'CONTINUE' | null; size?: number | string }) {
  const filter =
    choice === 'END'
      ? 'hue-rotate(80deg) saturate(1.8) brightness(1.15) drop-shadow(0 0 0.35em rgba(74,222,128,0.85))'
      : choice === 'CONTINUE'
        ? 'hue-rotate(-28deg) saturate(2) drop-shadow(0 0 0.35em rgba(239,68,68,0.85))'
        : 'grayscale(1) brightness(0.45)';
  return (
    <span
      role="img"
      aria-label={choice === 'END' ? 'End the game' : choice === 'CONTINUE' ? 'Banish again' : 'Not yet revealed'}
      style={{ fontSize: size, filter, lineHeight: 1, display: 'inline-block', transition: 'filter 600ms ease' }}
    >
      🔥
    </span>
  );
}
