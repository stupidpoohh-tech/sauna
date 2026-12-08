import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api';
import { useMyMutation } from '@/hooks/useAtlas';
import { visitOrdinals, type PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import { formatWon } from '@/lib/format';
import type { Visit } from '@/lib/types';
import { Button, RatingInput } from '@/components/ui';
export function MyPlaceOverview({s,visits,onEdit}:{s:PlaceSummary;visits:Visit[];onEdit:()=>void}) {
 const [expanded,setExpanded]=useState(false);
 const rate=useMyMutation((rating:number|null)=>api.updatePlace(s.place.id,{rating}),{success:'장소 평점을 저장했습니다.'});
 const ordinals=useMemo(()=>visitOrdinals(visits),[visits]);
 const timeline=visits.slice().sort((a,b)=>b.visit_date.localeCompare(a.visit_date)||b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id));
 const shown=expanded?timeline:timeline.slice(0,3);
 const years=[...new Set(shown.map(v=>v.visit_date.slice(0,4)))];
 return <div className="place-personal-grid"><div className="place-personal-left">
   <section className="place-stats" data-testid="place-stats"><div className="place-stat-numbers"><div><strong>{s.visitCount}</strong><span>회</span><p>누적 한탕</p></div><div><strong>{s.visitsThisYear}</strong><span>회</span><p>올해 한탕</p></div></div><dl><div><dt>첫 방문</dt><dd>{s.firstVisit&&formatDotDate(s.firstVisit)}</dd></div><div><dt>최근 방문</dt><dd>{s.lastVisit&&formatDotDate(s.lastVisit)}</dd></div></dl>{s.spentCount>0&&<p className="place-spending">누적 지출 {formatWon(s.totalSpent)} · {s.spentCount}회 기록</p>}</section>
   <section className="place-rating"><div className="place-section-heading"><h2>나의 한탕 평점</h2><strong>{s.avgRating==null?'미평가':`${s.avgRating}탕`}</strong></div><fieldset disabled={rate.isPending}><RatingInput value={s.avgRating} onChange={v=>rate.mutate(v)} label="나의 장소 평점"/></fieldset><p className="place-hint" aria-live="polite">{rate.isPending?'저장 중입니다…':rate.isError?'저장하지 못했습니다. 기존 평점은 유지됩니다. 다시 선택해 주세요.':rate.isSuccess?'저장되었습니다.':'표적을 눌러 평가하세요. 다시 누르면 취소됩니다.'}</p><p className="place-hint">평점은 기본적으로 나만 봅니다.{s.sauna&&<> 공개 여부와 한줄평은 <Link to="?tab=reviews" className="text-pine" data-testid="to-review-tab">한줄평 탭</Link>에서 정합니다.</>}</p></section>
   <section><div className="place-section-heading"><h2>나만의 메모</h2><Button size="sm" variant="ghost" onClick={onEdit}>{s.place.personal_note?'수정':'작성'}</Button></div><p className="place-note">{s.place.personal_note??'기억하고 싶은 순간을 남겨보세요.'}</p><p className="place-hint">나만 볼 수 있습니다. 공개 평가는 한줄평 탭에서 남길 수 있습니다.</p></section>
 </div><section className="place-history"><div className="place-section-heading"><h2>한탕 일지</h2>{timeline.length>3&&<button onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}>{expanded?'접기':`전체 ${timeline.length}회 보기 →`}</button>}</div><div data-testid="timeline">{years.map(y=><section key={y}><h3>{y}년 <span>· {timeline.filter(v=>v.visit_date.startsWith(y)).length}회 한탕</span></h3><ol>{shown.filter(v=>v.visit_date.startsWith(y)).map(v=><li key={v.id}><Link to={`/visits/${v.id}/edit`} aria-label={`${v.visit_date} 방문 기록 상세`}><time dateTime={v.visit_date}>{v.visit_date.slice(5).replace('-','.')}</time><div><strong>{ordinals.get(v.id)}번째 한탕</strong>{v.memo&&<p className="place-visit-memo">{v.memo}</p>}<p className="place-hint">{[v.amount!=null?formatWon(v.amount):'',v.visit_time?.slice(0,5),v.companion==='alone'?'혼자':v.companion==='together'?'함께':''].filter(Boolean).join(' · ')}</p></div><span aria-hidden>›</span></Link></li>)}</ol></section>)}</div>{timeline.length>3&&<button className="place-history-expand" onClick={()=>setExpanded(!expanded)}>{expanded?'최근 기록만 보기':`전체 방문 기록 ${timeline.length}회 보기`}</button>}</section></div>
}
