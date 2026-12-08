import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/stores/auth';
import { api } from '@/lib/api';
import { CATEGORY_LABEL, type Sauna } from '@/lib/types';
import { allRows, coverClient, SaunaIllustration } from '@/components/SaunaIllustration';
import { Button, EmptyState, ErrorState, Input, LoadingBlock, PageHeader, Select, Textarea } from '@/components/ui';

type Place=Pick<Sauna,'id'|'name'|'category'|'address'|'region'|'created_at'>;
const stages={default:'미제작',planned:'제작 예정',draft:'제작 중',custom:'등록 완료'};
type Stage=keyof typeof stages;
type Cover={sauna_id:string;revision:string;version:string|null;stage:Stage;size_bytes:number|null;source_note:string;updated_at:string};
const kb=(n:number)=>(n/1024).toFixed(1)+' KB';

async function optimize(file:File) {
  if(!['image/png','image/webp'].includes(file.type)||file.size>12*1024*1024) throw Error('12MB 이하 PNG 또는 WebP 파일을 선택해 주세요.');
  const bitmap=await createImageBitmap(file);
  try {
    const side=Math.min(512,Math.max(bitmap.width,bitmap.height)), ratio=side/Math.max(bitmap.width,bitmap.height);
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=side;
    const ctx=canvas.getContext('2d')!;
    const w=Math.max(1,Math.round(bitmap.width*ratio)),h=Math.max(1,Math.round(bitmap.height*ratio));
    ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,Math.floor((side-w)/2),Math.floor((side-h)/2),w,h);
    for(const quality of [0.94,0.86,0.78]) {
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',quality));
      if(blob?.type==='image/webp' && (blob.size<=102400 || (quality===0.78 && blob.size<=256000))) return {blob,side};
    }
    throw Error('250KB 이하의 WebP로 변환할 수 없습니다.');
  } finally { bitmap.close(); }
}

export function AdminIllustrations(){
  const user=useAuth(s=>s.user);
  const admin=useQuery({queryKey:['isAdmin',user?.id],queryFn:()=>api.isAdmin(),enabled:!!user});
  if(admin.isLoading) return <LoadingBlock/>;
  if(!admin.data || !coverClient) return <EmptyState title="관리자 계정으로 로그인해 주세요."/>;
  return <Archive userId={user!.id}/>;
}
function Archive({userId}:{userId:string}){
  const [term,setTerm]=useState(''),[region,setRegion]=useState(''),[category,setCategory]=useState(''),[filter,setFilter]=useState(''),[selected,choose]=useState('');
  const q=useQuery({queryKey:['cover-admin',userId],queryFn:async()=>{
    const [places,covers]=await Promise.all([
      allRows<Place>((a,b)=>coverClient!.from('saunas').select('id,name,category,address,region,created_at').order('created_at',{ascending:false}).order('id').range(a,b)),
      allRows<Cover>((a,b)=>coverClient!.from('sauna_illustrations').select('sauna_id,revision,version,stage,size_bytes,source_note,updated_at').order('sauna_id').range(a,b))
    ]);
    return {places,covers:new Map(covers.map(c=>[c.sauna_id,c]))};
  }});
  if(q.isLoading)return <LoadingBlock/>;
  if(!q.data)return <ErrorState error={q.error} onRetry={()=>q.refetch()}/>;
  const {places,covers}=q.data;
  const done=[...covers.values()].filter(c=>c.version),sum=done.reduce((a,c)=>a+(c.size_bytes??0),0);
  const shown=places.filter(p=>{
    const c=covers.get(p.id);
    return p.name.includes(term)&&(!region||p.region===region)&&(!category||category===p.category)&&(!filter||(filter==='missing'?!c?.version:filter===(c?.stage??'default')));
  });
  const place=places.find(p=>p.id===selected);
  return <main className="mx-auto max-w-4xl space-y-4 px-5 pb-12">
    <PageHeader title="외관 아카이브 관리"/>
    <p>전체 {places.length}곳 · 등록 {done.length}곳 · 미등록 {places.length-done.length}곳 · 완성률 {places.length?(done.length*100/places.length).toFixed(1):0}%</p>
    <p className="text-sm text-mute">등록 이미지 합계 {kb(sum)} · 평균 {kb(done.length?sum/done.length:0)}</p>
    <div className="grid grid-cols-2 gap-2"><Input aria-label="목욕탕 이름" placeholder="목욕탕 이름 검색" value={term} onChange={e=>setTerm(e.target.value)}/>
    <Select aria-label="지역" value={region} onChange={e=>setRegion(e.target.value)}><option value="">전체 지역</option>{[...new Set(places.map(p=>p.region).filter(Boolean))].sort().map(r=><option key={r} value={r!}>{r}</option>)}</Select>
    <Select aria-label="시설 유형" value={category} onChange={e=>setCategory(e.target.value)}><option value="">전체 시설</option>{Object.entries(CATEGORY_LABEL).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select>
    <Select aria-label="제작 상태" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">전체 상태</option><option value="missing">일러스트 미등록</option>{Object.entries(stages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></div>
    {place && <Editor key={place.id+(covers.get(place.id)?.revision??'')} place={place} cover={covers.get(place.id)} close={()=>choose('')}/>}
    {shown.map(p=>{const c=covers.get(p.id);return <button type="button" key={p.id} onClick={()=>{choose(p.id);window.scrollTo(0,0);}} className="flex w-full items-center gap-3 border-b border-line py-3 text-left"><SaunaIllustration id={p.id} category={p.category} name={p.name}/><span><b>{p.name}</b> · {stages[c?.stage??'default']}<br/><small>{CATEGORY_LABEL[p.category]} · {p.address} · 등록 {p.created_at.slice(0,10)}{c && ' · 수정 '+c.updated_at.slice(0,10)}</small></span></button>;})}
    {!shown.length && <p>해당하는 사우나가 없습니다.</p>}
  </main>;
}
function Editor({place,cover,close}:{place:Place;cover?:Cover;close:()=>void}){
  const qc=useQueryClient();
  const [stage,setStage]=useState<Stage>(cover?.stage??'default'),[note,setNote]=useState(cover?.source_note??''),[rights,setRights]=useState(false);
  const [image,setImage]=useState<Awaited<ReturnType<typeof optimize>>|null>(null),[url,setUrl]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState('');
  const seq=useRef(0);
  useEffect(()=>{if(!image){setUrl('');return;}const u=URL.createObjectURL(image.blob);setUrl(u);return()=>URL.revokeObjectURL(u);},[image]);
  async function pick(file?:File){
    if(!file)return;const sequence=++seq.current;setBusy(true);setErr('');setImage(null);setRights(false);
    try{const next=await optimize(file);if(sequence===seq.current)setImage(next);}catch(e){setErr(String(e));}finally{if(sequence===seq.current)setBusy(false);}
  }
  async function save(action:string){
    if(action==='delete'&&!window.confirm('이 사우나의 대표 이미지를 삭제할까요?'))return;
    setBusy(true);setErr('');
    try{
      const {data}=await coverClient!.auth.getSession();
      if(!data.session)throw Error('다시 로그인해 주세요.');
      const form=new FormData();Object.entries({action,stage,note,revision:cover?.revision??'',rights:rights?'yes':'no'}).forEach(([k,v])=>form.set(k,v));
      if(action==='upload' && image)form.set('image',image.blob,'cover.webp');
      const res=await fetch('/api/illustrations/'+place.id,{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token},body:form});
      if(!res.ok)throw Error((await res.json()).message);
      await Promise.all(['cover-admin','public-sauna-covers'].map(k=>qc.invalidateQueries({queryKey:[k]})));close();
    }catch(e){setErr(String(e));}finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-lg border border-line p-4">
    <h2>{place.name}</h2><p>{place.address}</p><SaunaIllustration id={place.id} category={place.category} name={place.name} size={72}/>
    <label className="block rounded border border-dashed border-line p-3" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)void pick(e.dataTransfer.files[0]);}}>외관 일러스트 선택 또는 끌어놓기<input className="block" type="file" disabled={busy} accept="image/png,image/webp" onChange={e=>void pick(e.target.files?.[0])}/></label>
    {image&&url&&<><div className="flex gap-2">{['#fff','repeating-conic-gradient(#dde1e5 0% 25%,white 0% 50%) 0 0/16px 16px','#edf6ff'].map((background,i)=><img key={background} alt={['흰 배경','투명도 확인','도감 배경'][i]} src={url} className="w-1/4 rounded border border-line" style={{background}}/>)}</div><small>{image.side} × {image.side}px · {kb(image.blob.size)}</small>
    <label className="block"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> 직접 제작했거나 필요한 사용 권리를 확보했습니다.</label></>}
    {!cover?.version && <label className="block">제작 상태<Select value={stage} onChange={e=>setStage(e.target.value as Stage)}>{Object.entries(stages).filter(([k])=>k!=='custom').map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>}
    <label className="block">출처 및 관리자 메모<Textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>
    {err&&<p role="alert">{err}</p>}
    <div className="flex flex-wrap gap-2"><Button loading={busy} disabled={!!image&&!rights} onClick={()=>save(image?'upload':'update')}>저장</Button>{cover?.version&&<Button disabled={busy} onClick={()=>save('delete')}>이미지 삭제</Button>}<Button disabled={busy} onClick={close}>닫기</Button></div>
  </section>;
}
