const names = ['bathhouse','mascot','resting','onsen','bucket','towel','sauna','duck','linen'] as const;
export function BathSprite({ name, size = 72, className = '' }: {
  name: typeof names[number]; size?: number; className?: string;
}) {
  const index = names.indexOf(name);
  return <span aria-hidden="true" className={'pixel-art ' + className} style={{
    width: size, height: size, backgroundPosition: `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 50}%`
  }} />;
}
