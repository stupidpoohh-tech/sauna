import { SaunaIllustration } from '@/components/SaunaIllustration';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { BathSprite } from '@/components/BathSprite';
import { Logo } from '@/components/layout/AppShell';
import { PlanThumb } from '@/components/plan/PlanSvg';

const links = [
  ['/explore','전국한탕','bathhouse'], ['/my/map','나의 한탕','onsen'],
  ['/visits/new','한탕 완료','towel'], ['/my/collection','한탕 도감','bucket'],
  ['/editor/new','탕 설계소','sauna'], ['/my/statistics','한탕 결산','duck'],
] as const;

export function HomePage() {
  const navigate = useNavigate();
  const [term,setTerm] = useState('');
  const user = useAuth(s => s.user);
  const { atlas } = useMyAtlas();
  const pubs = useQuery({ queryKey:['pubs','recent'], queryFn:() => api.listRecentPublications(8) });
  const places = useQuery({ queryKey:['saunas','','home'], queryFn:() => api.listSaunas({query:'',category:null}) });
  const visits = atlas?.data.visits.filter(v => v.visit_date <= atlas.today) ?? [];
  return <div className="town-home">
    <header className="town-head"><Logo /><nav aria-label="홈 메뉴">{links.filter(([to]) => ['/explore','/my/collection','/editor/new'].includes(to)).map(([to,label]) => <Link key={to} to={to}>{label}</Link>)}</nav><Link to={user ? '/my' : '/auth/login'}>{user ? '회원증' : '로그인'}</Link></header>
    <section className="town-hero"><div><p>대한민국 목욕탕 아카이브</p><h1><span>오늘도 한탕</span><br/>하시죠!</h1><p>건전한 한탕주의를 지향합니다.</p></div><div className="town-scene"><BathSprite name="bathhouse" size={230}/><BathSprite name="mascot" size={100}/></div></section>
    <form role="search" className="town-search" onSubmit={e => { e.preventDefault(); navigate('/explore?q='+encodeURIComponent(term.trim())); }}><Search size={20}/><input aria-label="사우나 검색" placeholder="어느 목욕탕으로 떠나시겠습니까?" value={term} onChange={e=>setTerm(e.target.value)}/><button>검색</button></form>
    <nav className="town-links" aria-label="바로가기">{links.map(([to,label,art])=><Link key={to} to={to}><BathSprite name={art} size={54}/>{label}</Link>)}</nav>
    {atlas && <section className="town-block"><h2>나의 한탕</h2><p>누적 {visits.length}회 · 발견한 탕 {atlas.summaries.filter(s=>s.visitCount>0).length}곳 · 올해 {visits.filter(v=>v.visit_date.startsWith(atlas.today.slice(0,4))).length}회 · 도면 {atlas.data.plans.length}장</p><div className="town-account-links"><Link to="/my/calendar">한탕 일지 →</Link><Link to="/my/wishlist">한탕 계획 →</Link><Link to="/my/plans">나의 탕 도면 →</Link></div>{[...visits].sort((a,b)=>b.visit_date.localeCompare(a.visit_date)).slice(0,1).map(v=><p key={v.id}>최근 방문 · <Link to={'/my/saunas/'+v.user_place_id}>{atlas.byPlaceId.get(v.user_place_id)?.name}</Link> · {v.visit_date}</p>)}</section>}
    {!user && <p className="town-join"><Link to="/auth/signup">한탕주의자 가입</Link> · 방문한 목욕탕을 나의 도감에 모아보세요.</p>}
    <div className="town-columns"><section className="town-block"><h2>최근 공개된 탕 도면</h2>{pubs.isLoading ? <p>도면을 불러오는 중입니다.</p> : pubs.isError ? <button onClick={()=>pubs.refetch()}>도면 다시 불러오기</button> : pubs.data?.length ? pubs.data.slice(0,3).map(p=><Link className="town-row" key={p.id} to={'/explore/plans/'+p.id}><PlanThumb plan={p.public_canvas_data} className="size-12" title={p.title}/><span>{p.title}</span></Link>) : <><p>아직 공개된 도면이 없습니다.</p><Link to="/editor/new">첫 탕 도면 만들기 →</Link></>}</section>
    <section className="town-block"><h2>최근 등록된 탕</h2>{places.isLoading ? <p>장소를 불러오는 중입니다.</p> : places.isError ? <button onClick={()=>places.refetch()}>장소 다시 불러오기</button> : places.data?.length ? [...places.data].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,3).map(p=><Link className="town-row" key={p.id} to={'/explore/saunas/'+p.id}><SaunaIllustration id={p.id} name={p.name} category={p.category} size={42}/><span>{p.name}</span></Link>) : <><p>첫 번째 목욕탕을 기다리고 있습니다.</p><Link to="/saunas/new">새로운 탕 등록 →</Link></>}</section></div>
  </div>;
}

