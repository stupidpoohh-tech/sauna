import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Sauna } from '@/lib/types';
import type { PlaceSummary } from '@/lib/domain/places';
import { facilitySummary } from '@/lib/floorplan/ops';
import type { PlanData } from '@/lib/floorplan/types';
import { getModule } from '@/lib/floorplan/modules';
import { facilityArt } from '@/components/plan/facilityArt';
import { AtlasMap } from '@/components/map/AtlasMap';
import { categoryLabel } from '@/components/SaunaBits';
export function FacilitySummary({plan,source}:{plan:PlanData;source:string}) {
 const facilities=facilitySummary(plan.objects);
 if(!facilities.length)return null;
 return <section className="place-facilities"><h2>시설 구성</h2><ul data-testid="facility-summary">{facilities.map(f=>{const object=plan.objects.find(o=>o.subtype===f.key);const art=object&&facilityArt(object,getModule(object.subtype));return <li key={f.key}>{art&&<img src={`/editor/${art}.webp`} alt=""/>}<span>{f.label}</span><small>{f.count}개</small></li>})}</ul><p className="place-hint">{source} · 실제 시설과 다를 수 있습니다.</p></section>;
}
export function PlaceInformation({sauna:s,summary}:{sauna:Sauna|null;summary?:PlaceSummary}) {
 const pubs=useQuery({queryKey:['pubs',s?.id,'latest'],queryFn:()=>api.listPublications(s!.id,'latest'),enabled:!!s});
 const rows=s?[['주소',s.address],['시설 유형',categoryLabel(s.category)],['영업시간',s.opening_hours],['이용요금',s.admission_fee],['연락처',s.phone],['홈페이지',s.website]]:[];
 const publicPlan=pubs.data?.[0];
 return <div className="place-information"><div><h2>목욕탕 정보</h2>{s?<dl className="place-info-list">{rows.filter(([,v])=>v).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{k==='연락처'?<a href={`tel:${v}`}>{v}</a>:k==='홈페이지'?<a href={v!} target="_blank" rel="noreferrer">홈페이지 ↗</a>:v}</dd></div>)}</dl>:<p className="place-hint">위치 확인 전인 개인 장소입니다. 공개 시설 정보가 없습니다.</p>}
 {publicPlan?<FacilitySummary plan={publicPlan.public_canvas_data} source={`사용자 공개 도면 ‘${publicPlan.title}’ 기준 · 검수된 시설 정보가 아닙니다`}/>:summary?.plans[0]&&<FacilitySummary plan={summary.plans[0].canvas_data} source={`나의 비공개 작업 데이터 ‘${summary.plans[0].title}’ 기준 · 본인에게만 표시`}/>}
 </div>{s?.latitude!=null&&s.longitude!=null&&<section><h2>찾아가는 길</h2><div className="place-location-map"><AtlasMap points={[{id:s.id,lat:s.latitude,lng:s.longitude,title:s.name}]} selectedId={s.id} variant="public" onSelect={()=>{}}/></div><p className="place-hint">{s.address}</p>{s.external_place_url&&<a href={s.external_place_url} target="_blank" rel="noreferrer">외부 지도에서 보기 ↗</a>}</section>}</div>;
}
