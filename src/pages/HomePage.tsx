import '@/home.css';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AtlasMap } from '@/components/map/AtlasMap';
import type { SaunaDirectoryRow } from '@/lib/types';
import { Search, ArrowRight, IdCard } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { BathSprite } from '@/components/BathSprite';
import { SaunaIllustration } from '@/components/SaunaIllustration';
import { Logo } from '@/components/layout/AppShell';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { RatingDisplay } from '@/components/ui';
import { categoryLabel } from '@/components/SaunaBits';

const shortcuts = [
  ['/explore','전국한탕','bathhouse'], ['/visits/new','한탕 완료','towel'],
  ['/my/collection','한탕 도감','bucket'], ['/editor/new','탕 설계소','sauna'],
  ['/my/statistics','한탕결산','duck'], ['/my/wishlist','한탕 계획','linen'],
] as const;
function Heading({title,to,label}:{title:string;to:string;label:string}) {
  return <div className="archive-section-title"><h2>{title}</h2><Link to={to}>{label}<ArrowRight size={14}/></Link></div>;
}
function HomeMap({places}:{places:SaunaDirectoryRow[]}) {
  const ref=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(false),[failed,setFailed]=useState(false);
  const navigate=useNavigate();
  useEffect(()=>{
    const el=ref.current;
    if(!el || !window.matchMedia('(min-width:1024px)').matches)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}});
    observer.observe(el);return()=>observer.disconnect();
  },[]);
  const points=places.filter(p=>p.latitude!=null&&p.longitude!=null).map(p=>({id:p.id,lat:p.latitude!,lng:p.longitude!,title:p.name}));
  return <section className="archive-home-map archive-section" ref={ref}><Heading title="한탕지도" to="/explore" label="지도에서 탐색"/><div className="archive-map-frame">{visible&&!failed?<AtlasMap points={points} variant="public" selectedId={null} onSelect={id=>id && navigate('/explore/saunas/'+id)} onStatus={s=>setFailed(s==='error')}/>:<Link to="/explore">전국한탕에서 목욕탕 찾아보기 →</Link>}</div></section>;
}
export function HomePage() {
  const navigate=useNavigate(),user=useAuth(s=>s.user);
  const [term,setTerm]=useState('');
  const {atlas,isLoading,error,refetch}=useMyAtlas();
  const pubs=useQuery({queryKey:['pubs','recent'],queryFn:()=>api.listRecentPublications(6)});
  const places=useQuery({queryKey:['saunas','','home'],queryFn:()=>api.listSaunas({query:'',category:null})});
  const visits=atlas?.data.visits.filter(v=>v.visit_date<=atlas.today)??[];
  const latest=[...visits].sort((a,b)=>b.visit_date.localeCompare(a.visit_date)).slice(0,3);
  const stats=[['누적 한탕',visits.length,'회'],['발견한 탕',atlas?.summaries.filter(s=>s.visitCount>0).length??0,'곳'],['올해 한탕',visits.filter(v=>v.visit_date.startsWith(atlas?.today.slice(0,4)??'')).length,'회'],['수집한 도면',atlas?.data.plans.length??0,'장']];
  return <div className="archive-home">
    <header className="archive-header"><Link to="/" aria-label="홈"><Logo/></Link><nav aria-label="홈 메뉴">{[['/','홈'],['/explore','전국한탕'],['/my/collection','한탕 도감'],['/editor/new','탕 설계소'],['/my','MY']].map(([to,label])=><Link key={to} to={to} aria-current={to==='/'?'page':undefined}>{label}</Link>)}</nav><Link className="archive-account" to={user?'/my':'/auth/login'}><IdCard size={18}/>{user?'회원증':'로그인'}</Link></header>
    <section className="archive-poster"><div className="archive-poster-copy"><p>대한민국 목욕탕 아카이브</p><h1>오늘도 한탕<br/>하시죠!</h1><p>건전한 한탕주의를 지향합니다.</p></div><img src="/social/hantang-share.jpg" alt="목욕탕과 노천탕에서 한탕을 즐기는 마스코트"/></section>
    <form className="archive-search" role="search" onSubmit={e=>{e.preventDefault();navigate('/explore?q='+encodeURIComponent(term.trim()));}}><Search size={21}/><input value={term} onChange={e=>setTerm(e.target.value)} aria-label="사우나 검색" placeholder="어느 목욕탕으로 떠나시겠습니까?"/><button aria-label="검색"><ArrowRight size={22}/></button></form>
    <nav className="archive-shortcuts" aria-label="바로가기">{shortcuts.map(([to,label,art],i)=><Link key={to} to={to} className={i>3?'desktop-shortcut':''}><BathSprite name={art} size={46}/><span>{label}</span></Link>)}</nav>
    {user ? <div className="archive-personal">
      <section className="archive-dashboard"><Heading title="나의 한탕" to="/my/statistics" label="한탕결산"/>{isLoading?<div className="archive-skeleton"/>:error?<button onClick={()=>refetch()}>내 기록 다시 불러오기</button>:<><div className="archive-stats">{stats.map(([label,n,unit])=><div key={label}><p><b>{n}</b><span>{unit}</span></p><small>{label}</small></div>)}</div><div className="archive-personal-links"><Link to="/my/calendar">한탕 일지</Link><Link to="/my/wishlist">한탕 계획</Link><Link to="/my/plans">나의 탕 도면</Link></div></>}</section>
      <section><Heading title="최근 한탕" to="/my/calendar" label="전체 기록"/>{latest.map(v=>{const s=atlas!.byPlaceId.get(v.user_place_id);return s&&<Link key={v.id} className="archive-recent" to={'/my/saunas/'+s.place.id}><SaunaIllustration id={s.place.sauna_id} name={s.name} category={s.category} size={64}/><div><h3>{s.name}</h3><p>{v.visit_date.replaceAll('-','.')} · 누적 {s.visitCount}회</p><RatingDisplay value={s.avgRating}/></div></Link>})}{!isLoading&&!error&&!latest.length&&<Link className="archive-empty" to="/visits/new">첫 번째 한탕을 기록해 보세요. →</Link>}</section>
    </div>:<section className="archive-join"><BathSprite name="resting" size={60}/><div><h2>다녀온 탕을 나만의 도감으로</h2><p>한탕의 기억과 공간을 차곡차곡 모아보세요.</p></div><Link to="/auth/signup">시작하기 <ArrowRight size={16}/></Link></section>}
    <section className="archive-section"><Heading title="새롭게 발견된 탕" to="/explore" label="전국한탕"/>{places.isLoading?<div className="archive-skeleton"/>:places.isError?<button onClick={()=>places.refetch()}>목욕탕 다시 불러오기</button>:places.data?.length?<div className="archive-gallery">{[...places.data].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,4).map(p=><Link key={p.id} to={'/explore/saunas/'+p.id}><div className="archive-art"><SaunaIllustration id={p.id} category={p.category} name={p.name} size={140}/></div><h3>{p.name}</h3><p>{p.region??p.address??'지역 미등록'} · {categoryLabel(p.category)}</p></Link>)}</div>:<Link className="archive-empty" to="/saunas/new">새로운 목욕탕을 발견하셨나요? 첫 탕 등록하기 →</Link>}</section>
    <section className="archive-section"><Heading title="탕 도면 아카이브" to="/explore" label="전체 보기"/>{pubs.isLoading?<div className="archive-skeleton"/>:pubs.isError?<button onClick={()=>pubs.refetch()}>도면 다시 불러오기</button>:pubs.data?.length?<div className="archive-gallery archive-plans">{pubs.data.slice(0,3).map(p=><Link key={p.id} to={'/explore/plans/'+p.id}><PlanThumb plan={p.public_canvas_data} title={p.title} className="archive-plan-thumb"/><h3>{p.sauna?.name??p.title}</h3><p>{[p.title,p.floor,p.author?.display_name].filter(Boolean).join(' · ')}</p></Link>)}</div>:<Link className="archive-empty" to="/editor/new"><BathSprite name="sauna" size={64}/><span>아직 발견되지 않은 탕의 구조를 기록해 보세요.<b>첫 탕 도면 만들기 →</b></span></Link>}</section>
    {places.data && <HomeMap places={places.data}/>}
    <footer className="archive-footer"><span>SAUNA <b>ALERT</b> · 건전한 한탕주의를 지향합니다.</span><Link to="/my/settings">서비스 정보</Link></footer>
  </div>;
}
