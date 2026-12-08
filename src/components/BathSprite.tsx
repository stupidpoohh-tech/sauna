const FRAMES = {
  bathhouse: [40, 30, 490, 380],
  mascot: [45, 435, 315, 215],
  resting: [380, 440, 285, 210],
} as const;

export function BathSprite({ name, size = 72, className = '' }: {
  name: keyof typeof FRAMES;
  size?: number;
  className?: string;
}) {
  const [x, y, width, height] = FRAMES[name];
  return (
    <svg viewBox={`${x} ${y} ${width} ${height}`} width={size} height={size}
      className={`bath-sprite ${className}`} aria-hidden="true" focusable="false">
      <image href="/bath-sprites.jpeg" width="1536" height="1024" />
    </svg>
  );
}
