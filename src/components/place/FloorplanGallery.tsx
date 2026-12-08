import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyMutation } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import type { PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import type { PlanData } from '@/lib/floorplan/types';
import { zoneLabel } from '@/lib/floorplan/types';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { PlanViewer, PlanDisclaimer } from '@/components/plan/PlanViewer';
import { PublishSheet } from '@/components/plan/PublishSheet';
import { NewFloorSheet } from '@/components/plan/PlanSheets';
import { Button, ErrorState, IconButton, LoadingBlock } from '@/components/ui';

type ViewPlan={id:string;title:string;floor:string;data:PlanData;publicId?:string};
export function FloorplanGallery({saunaId,summary,onCreate}:{saunaId:string|null;summary?:PlaceSummary;onCreate:()=>void}) {
 const user=useAuth(s=>s.user);
 const pubs=useQuery({queryKey:['pubs',saunaId,'latest'],queryFn:()=>api.listPublications(saunaId!,'latest'),enabled:!!saunaId});
 const mine=useQuery({queryKey:['myPubs',user?.id],queryFn:()=>api.myPublications(),enabled:!!user&&!!summary});
 const unpublish=useMyMutation((id:string)=>api.unpublish(id),{success:'도면을 비공개로 전환했습니다.',extraKeys:[['myPubs'],['pubs']]});
 const [view,setView]=useState<string|null>(null),[publish,setPublish]=useState<string|null>(null),[newFloor,setNewFloor]=useState(false),[floor,setFloor]=useState('');
 const privatePlans=user?summary?.plans??[]:[];
 const publicPlans=(pubs.data??[]).filter(p=>p.status==='published'&&!privatePlans.some(m=>m.id===p.floor_plan_id));
 const all:ViewPlan[]=[...privatePlans.map(p=>({id:p.id,title:p.title,floor:p.floor,data:p.canvas_data})),...publicPlans.map(p=>({id:p.id,title:p.title,floor:p.floor,data:p.public_canvas_data,publicId:p.id}))];
 const floors=[...new Set(all.map(p=>p.floor).filter(Boolean))];
 const selected=privatePlans.find(p=>p.id===publish);
 const card=(p:ViewPlan)=><button className="place-plan-thumb" onClick={()=>setView(p.id)} aria-label={`${p.title||'제목 없음'} 도면 보기`} disabled={!p.data.objects.length}>{p.data.objects.length?<PlanThumb plan={p.data} title={p.title}/>:<span>아직 배치된 시설이 없습니다.</span>}</button>;
 return <section><div className="place-section-heading"><h2>탕 도면 아카이브</h2><Button size="sm" onClick={()=>summary?setNewFloor(true):onCreate()}>＋ 새 도면</Button></div>
 {floors.length>1&&<div className="place-floor-filter"><label>층 선택 <select value={floor} onChange={e=>setFloor(e.target.value)}><option value="">전체 층</option>{floors.map(f=><option key={f}>{f}</option>)}</select></label></div>}
 {summary&&privatePlans.length>0&&<section className="place-plan-section"><h3>나의 탕 도면</h3>{mine.error&&<ErrorState error={mine.error} onRetry={()=>mine.refetch()}/>}<div className="place-plan-grid">{privatePlans.filter(p=>!floor||p.floor===floor).map(p=>{const pub=mine.data?.find(x=>x.floor_plan_id===p.id);return <article key={p.id}>{card(all.find(x=>x.id===p.id)!)}<h4>{p.title||'제목 없음'}</h4><p>{[p.floor,zoneLabel(p.zone)].filter(Boolean).join(' · ')} · {mine.isLoading?'공개 상태 확인 중':mine.error?'공개 상태 확인 실패':pub?.status==='published'?'공개 중':'비공개'}</p><p>최근 수정 {formatDotDate(p.updated_at)}</p><div className="place-plan-links"><button disabled={!p.canvas_data.objects.length} onClick={()=>setView(p.id)}>도면 보기</button><Link to={`/editor/${p.id}`}>편집</Link><button onClick={()=>setPublish(p.id)} disabled={mine.isLoading||!!mine.error}>공개 설정</button>{pub?.status==='published'&&<button disabled={unpublish.isPending} onClick={()=>unpublish.mutate(pub.id)}>비공개로 전환</button>}</div></article>})}</div></section>}
 {pubs.isLoading&&saunaId&&<LoadingBlock/>}{pubs.error&&<ErrorState error={pubs.error} onRetry={()=>pubs.refetch()}/>}
 {publicPlans.length>0&&<section className="place-plan-section"><h3>한탕주의자들의 도면</h3><PlanDisclaimer/><div className="place-plan-grid">{publicPlans.filter(p=>!floor||p.floor===floor).map(p=><article key={p.id}>{card(all.find(x=>x.id===p.id)!)}<h4>{p.title||'제목 없음'}</h4><p>{[p.floor,zoneLabel(p.zone),p.author?.display_name].filter(Boolean).join(' · ')}</p><div className="place-plan-links"><button onClick={()=>setView(p.id)}>도면 보기</button><Link to={`/explore/plans/${p.id}`}>공개 도면 상세 →</Link></div></article>)}</div>{publicPlans.length>=2&&<Link to={`/explore/saunas/${saunaId}/compare?a=${publicPlans[0].id}&b=${publicPlans[1].id}`}>도면 나란히 비교하기 →</Link>}</section>}
 {!all.length&&!pubs.isLoading&&!pubs.error&&<div className="place-empty"><h3>아직 작성된 탕 도면이 없습니다.</h3><p>탕 설계소에서 이 목욕탕의 구조를 기록해 보세요.</p><Button onClick={onCreate}>＋ 새 도면 만들기</Button></div>}
 {view&&<FloorplanViewer plans={all.filter(p=>p.data.objects.length>0)} selected={view} onSelect={setView} onClose={()=>setView(null)}/>}
 {summary&&<NewFloorSheet open={newFloor} onClose={()=>setNewFloor(false)} placeId={summary.place.id} order={summary.plans.length}/>}
 {selected&&summary&&<PublishSheet open onClose={()=>setPublish(null)} plan={selected} place={summary} publication={mine.data?.find(p=>p.floor_plan_id===selected.id)}/>}
 </section>;
}
function FloorplanViewer({plans,selected,onSelect,onClose}:{plans:ViewPlan[];selected:string;onSelect:(id:string)=>void;onClose:()=>void}) {
 const ref=useRef<HTMLDivElement>(null);
 const plan=plans.find(p=>p.id===selected)!;
 useEffect(()=>{const prev=document.activeElement as HTMLElement;ref.current?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();if(e.key==='Tab'){const els=ref.current?.querySelectorAll<HTMLElement>('button,a,select');if(!els?.length)return;const first=els[0],last=els[els.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===ref.current)){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);prev?.focus()};},[onClose]);
 return createPortal(<div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="탕 도면 전체화면" className="place-viewer"><header><div><h2>{plan.title||'제목 없음'}</h2><p>{plan.floor} · 열람 전용</p></div><IconButton label="도면 닫기" onClick={onClose}><X/></IconButton></header>{plans.length>1&&<label className="place-viewer-select">도면 / 층 <select value={selected} onChange={e=>onSelect(e.target.value)}>{plans.map(p=><option key={p.id} value={p.id}>{p.floor} · {p.title||'제목 없음'}</option>)}</select></label>}<PlanViewer key={plan.id} plan={plan.data} title={plan.title} className="place-viewer-canvas"/>{plan.publicId&&<Link className="place-viewer-link" to={`/explore/plans/${plan.publicId}`}>작성자와 공개 도면 상세 보기 →</Link>}</div>,document.body);
}
