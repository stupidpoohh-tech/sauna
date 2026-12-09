import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Pencil, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import type { PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import type { PlanData } from '@/lib/floorplan/types';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { PlanViewer, PlanDisclaimer } from '@/components/plan/PlanViewer';
import { SHARED_KEY, SharedHistorySheet, UploadSharedSheet } from '@/components/plan/SharedPlanSheets';
import type { SharedPlan } from '@/lib/sharedPlans';
import { toast } from '@/stores/toast';
import { NewFloorSheet } from '@/components/plan/PlanSheets';
import { Button, ErrorState, IconButton, LoadingBlock } from '@/components/ui';

type ViewPlan={id:string;title:string;floor:string;data:PlanData;note?:string};
/**
 * 탕 도면 탭: 사우나·층별 공동 도면 1개씩. 누구나 보고, 로그인하면 "수정하기"로 내 작업본에 가져와 고친 뒤 올립니다.
 * 올리면 바로 반영되고 기록이 남습니다(관리자는 이전 판으로 되돌릴 수 있음).
 */
export function FloorplanGallery({saunaId,summary,onCreate}:{saunaId:string|null;summary?:PlaceSummary;onCreate:()=>void}) {
 const user=useAuth(s=>s.user);
 const navigate=useNavigate();
 const location=useLocation();
 const shared=useQuery({queryKey:[...SHARED_KEY,saunaId],queryFn:()=>api.listSharedPlans(saunaId!),enabled:!!saunaId});
 const admin=useQuery({queryKey:['isAdmin',user?.id],queryFn:()=>api.isAdmin(),enabled:!!user});
 const [view,setView]=useState<string|null>(null),[upload,setUpload]=useState<string|null>(null),[newFloor,setNewFloor]=useState(false),[history,setHistory]=useState<SharedPlan|null>(null),[opening,setOpening]=useState<string|null>(null);
 const plans=shared.data??[];
 const mine=user?summary?.plans??[]:[];
 const all:ViewPlan[]=[...plans.map(p=>({id:p.id,title:p.title,floor:p.floor,data:p.canvas_data,note:`공동 도면 ${p.version}판`})),...mine.map(p=>({id:p.id,title:p.title,floor:p.floor,data:p.canvas_data,note:'나의 작업본 · 본인에게만 표시'}))];
 const toLogin=()=>navigate(`/auth/login?next=${encodeURIComponent(location.pathname+location.search)}`);
 const edit=async(p:SharedPlan)=>{
  if(!user)return toLogin();
  setOpening(p.id);
  try{const id=await api.checkoutSharedPlan(p.id);navigate(`/editor/${id}`);}catch(e){toast.error(e);}finally{setOpening(null);}
 };
 const addFloor=()=>{if(!user)return toLogin();if(summary)setNewFloor(true);else onCreate();};
 const uploading=mine.find(p=>p.id===upload);
 const card=(p:ViewPlan)=><button className="place-plan-thumb" onClick={()=>setView(p.id)} aria-label={`${p.floor} ${p.title||'제목 없음'} 도면 보기`} disabled={!p.data.objects.length}>{p.data.objects.length?<PlanThumb plan={p.data} title={p.title}/>:<span>아직 배치된 시설이 없습니다.</span>}</button>;
 return <section data-testid="shared-plans"><div className="place-section-heading"><h2>탕 도면</h2><Button size="sm" onClick={addFloor} data-testid="shared-new-floor">＋ 새 층 도면</Button></div>
 <p className="place-hint">층마다 도면 1개를 한탕주의자들이 함께 고칩니다. 올리면 바로 반영되고, 누가 언제 고쳤는지 기록됩니다.</p>
 {shared.isLoading&&saunaId&&<LoadingBlock/>}{shared.error&&<ErrorState error={shared.error} onRetry={()=>shared.refetch()}/>}
 {plans.length>0&&<><PlanDisclaimer className="mt-2"/><div className="place-plan-grid">{plans.map(p=><article key={p.id} data-testid="shared-plan">{card(all.find(x=>x.id===p.id)!)}<h4>{p.floor}{p.title&&` · ${p.title}`}</h4><p className="num">{p.version}판 · 최근 수정 {formatDotDate(p.updated_at)}{p.updated_by_name&&` · ${p.updated_by_name}`}</p><div className="place-plan-links"><button onClick={()=>setView(p.id)}>도면 보기</button><button onClick={()=>edit(p)} disabled={opening===p.id} data-testid="shared-edit"><Pencil className="size-4"/> {opening===p.id?'여는 중':'수정하기'}</button>{admin.data&&<button onClick={()=>setHistory(p)} data-testid="shared-history-open">변경 기록</button>}</div></article>)}</div></>}
 {mine.length>0&&<section className="place-plan-section"><h3>나의 작업본</h3><p className="place-hint">편집한 내용은 내 작업본에 자동 저장되고, 올려야 공동 도면에 반영됩니다.</p><div className="place-plan-grid">{mine.map(p=>{const sp=plans.find(x=>x.id===p.shared_plan_id);const behind=sp&&p.shared_base_version!=null&&sp.version>p.shared_base_version;return <article key={p.id} data-testid="my-working-plan">{card(all.find(x=>x.id===p.id)!)}<h4>{p.floor}{p.title&&` · ${p.title}`}</h4><p>{sp?`공동 도면 ${p.shared_base_version}판을 바탕으로 함${behind?` · 지금은 ${sp.version}판`:''}`:'아직 올리지 않은 도면'} · 저장 {formatDotDate(p.updated_at)}</p><div className="place-plan-links"><Link to={`/editor/${p.id}`}>이어서 편집</Link><button onClick={()=>setUpload(p.id)} disabled={!p.canvas_data.objects.length} data-testid="shared-upload-open">공동 도면에 올리기</button></div></article>})}</div></section>}
 {!plans.length&&!mine.length&&!shared.isLoading&&!shared.error&&<div className="place-empty"><h3>아직 등록된 탕 도면이 없습니다.</h3><p>탕 설계소에서 이 목욕탕의 구조를 그려 올리면 다른 한탕주의자들도 함께 고칠 수 있습니다.</p><Button onClick={addFloor}>＋ 첫 도면 그리기</Button></div>}
 {view&&<FloorplanViewer plans={all.filter(p=>p.data.objects.length>0)} selected={view} onSelect={setView} onClose={()=>setView(null)}/>}
 {summary&&<NewFloorSheet open={newFloor} onClose={()=>setNewFloor(false)} placeId={summary.place.id} order={summary.plans.length}/>}
 {uploading&&<UploadSharedSheet open onClose={()=>setUpload(null)} plan={uploading} place={summary}/>}
 <SharedHistorySheet plan={history} onClose={()=>setHistory(null)}/>
 </section>;
}
function FloorplanViewer({plans,selected,onSelect,onClose}:{plans:ViewPlan[];selected:string;onSelect:(id:string)=>void;onClose:()=>void}) {
 const ref=useRef<HTMLDivElement>(null);
 const plan=plans.find(p=>p.id===selected)!;
 useEffect(()=>{const prev=document.activeElement as HTMLElement;ref.current?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();if(e.key==='Tab'){const els=ref.current?.querySelectorAll<HTMLElement>('button,a,select');if(!els?.length)return;const first=els[0],last=els[els.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===ref.current)){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);prev?.focus()};},[onClose]);
 return createPortal(<div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="탕 도면 전체화면" className="place-viewer"><header><div><h2>{plan.title||'제목 없음'}</h2><p>{[plan.floor,plan.note].filter(Boolean).join(' · ')} · 열람 전용</p></div><IconButton label="도면 닫기" onClick={onClose}><X/></IconButton></header>{plans.length>1&&<label className="place-viewer-select">도면 / 층 <select value={selected} onChange={e=>onSelect(e.target.value)}>{plans.map(p=><option key={p.id} value={p.id}>{p.floor} · {p.title||'제목 없음'}</option>)}</select></label>}<PlanViewer key={plan.id} plan={plan.data} title={plan.title} className="place-viewer-canvas"/></div>,document.body);
}
