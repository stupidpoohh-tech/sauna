import { BathSprite } from './BathSprite';
// Existing assets only: jjimjilbang shares the kiln until a dedicated complex is supplied.
export const PLACE_TYPE_ART = {
  bathhouse: 'bathhouse', sauna: 'sauna', private_sauna: 'sauna', hot_spring: 'onsen',
  jjimjilbang: 'kiln', hanjeungmak: 'kiln', other: 'bathhouse',
} as const;
export function PlaceTypeArtwork({category,size=64}:{category?:string|null;size?:number}) {
  const art=PLACE_TYPE_ART[category as keyof typeof PLACE_TYPE_ART]??'bathhouse';
  return <span role="img" aria-label="시설 유형 공용 일러스트" className="place-type-art">
    {art==='kiln'?<img src="/editor/kiln.webp" alt="" width={size} height={size} style={{width:size,height:size,objectFit:'contain'}}/>:<BathSprite name={art} size={size}/>}
  </span>;
}
