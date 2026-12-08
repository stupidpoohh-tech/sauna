import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiOrNull } from '@/lib/api';
import { SupabaseApi } from '@/lib/api/supabaseApi';
import { BathSprite } from './BathSprite';

export const coverClient = apiOrNull instanceof SupabaseApi ? apiOrNull.illustrationClient : null;
export async function allRows<T>(page: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let start=0;;start+=500) {
    const {data,error}=await page(start,start+499);
    if(error) throw new Error(error.message);
    rows.push(...(data??[]));
    if(!data || data.length<500) return rows;
  }
}

export function SaunaIllustration({ id, category, name, size=56, detail=false }: {
  id?: string|null; category?: string|null; name: string; size?: number; detail?: boolean
}) {
  const covers=useQuery({queryKey:['public-sauna-covers'],enabled:!!coverClient && !!id,staleTime:60000,retry:false,queryFn:async()=>{
    const rows=await allRows<{sauna_id:string;version:string}>((a,b)=>coverClient!.rpc('public_sauna_covers').range(a,b));
    return Object.fromEntries(rows.map(r=>[r.sauna_id,r.version]));
  }});
  const [failed,setFailed]=useState('');
  const version=id && covers.data?.[id];
  const custom=version && failed!==version;
  const facility=category==='hot_spring'?'onsen':category==='private_sauna'||category==='sauna'?'sauna':'bathhouse';
  return <span className="inline-flex shrink-0 flex-col items-center gap-1">
    {custom ? <img loading="lazy" src={'/api/illustrations/'+id+'?v='+version} alt={name+' 외관 일러스트'} width={size} height={size} style={{width:size,height:size,objectFit:'contain',imageRendering:'pixelated'}} onError={()=>setFailed(version)} />
    : category==='hanjeungmak'||category==='jjimjilbang' ? <img alt="한증막 기본 일러스트" src="/editor/kiln.webp" width={size} height={size} style={{width:size,height:size,objectFit:'contain'}}/>
    : <BathSprite name={facility} size={size}/>}
    {detail && <small className="text-xs text-mute">{custom?'실제 외관을 바탕으로 재현한 한탕주의보 일러스트입니다.':'아직 외관 아카이브가 제작되지 않았습니다.'}</small>}
  </span>;
}
