import '@/home.css';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';


import { Search, ArrowRight, IdCard, DraftingCompass, Map } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { BathSprite } from '@/components/BathSprite';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { visitOrdinals } from '@/lib/domain/places';
import { Logo } from '@/components/layout/AppShell';
import { PlanThumb } from '@/components/plan/PlanSvg';

import { categoryLabel } from '@/components/SaunaBits';

const shortcuts = [
  ['/explore','전국한탕','bathhouse'], ['/visits/new','한탕 완료','towel'],
  ['/my/collection','한탕 도감','bucket'], ['/editor/new','탕 설계소','sauna'],
] as const;
function Heading({title,to,label}:{title:string;to:string;label:string}) {
  return <div className="archive-section-title"><h2>{title}</h2><Link to={to}>{label}<ArrowRight size={14}/></Link></div>;
}
export function HomePage() {
  const navigate=useNavigate(),user=useAuth(s=>s.user);
  const [term,setTerm]=useState('');
  const {atlas,isLoading,error,refetch}=useMyAtlas();
  const pubs=useQuery({queryKey:['pubs','recent'],queryFn:()=>api.listRecentPublications(6)});
  const places=useQuery({queryKey:['saunas','','home'],queryFn:()=>api.listSaunas({query:'',category:null,order:'recent',limit:4})});
  const visits=atlas?.data.visits.filter(v=>v.visit_date<=atlas.today)??[];
  const latest=[...visits].sort((a,b)=>b.visit_date.localeCompare(a.visit_date)).slice(0,3);
  const ordinals=visitOrdinals(visits);
  const stats=[['누적 한탕',visits.length,'회'],['발견한 탕',atlas?.summaries.filter(s=>s.visitCount>0).length??0,'곳'],['올해 한탕',visits.filter(v=>v.visit_date.startsWith(atlas?.today.slice(0,4)??'')).length,'회'],['수집한 도면',atlas?.data.plans.length??0,'장']];
  return <div className="archive-home">
    <header className="archive-header"><Link to="/" aria-label="홈"><Logo/></Link><nav aria-label="홈 메뉴">{[['/','홈'],['/explore','전국한탕'],['/my/collection','한탕 도감'],['/editor/new','탕 설계소'],['/my','MY']].map(([to,label])=><Link key={to} to={to} aria-current={to==='/'?'page':undefined}>{label}</Link>)}</nav><Link className="archive-account" to={user?'/my':'/auth/login'}><IdCard size={18}/>{user?'회원증':'로그인'}</Link></header>
    <section className="archive-poster"><div className="archive-poster-copy"><p>대한민국 목욕탕 아카이브</p><h1>오늘도 <em>한탕</em><br/>하시죠!</h1><p>건전한 한탕주의를 지향합니다.</p></div></section>
    <form className="archive-search" role="search" onSubmit={e=>{e.preventDefault();navigate('/explore?q='+encodeURIComponent(term.trim()));}}><Search size={21}/><input value={term} onChange={e=>setTerm(e.target.value)} aria-label="사우나 검색" placeholder="어느 목욕탕으로 떠나시겠습니까?"/><button aria-label="검색"><ArrowRight size={22}/></button></form>
    <nav className="archive-shortcuts" aria-label="바로가기">{shortcuts.map(([to,label,art],i)=><Link key={to} to={to} className={i>3?'desktop-shortcut':''}>{art==='sauna'?<DraftingCompass className="archive-design-icon" size={40}/>:<BathSprite name={art} size={44}/>}<span>{label}</span></Link>)}</nav>
    {user ? <div className="archive-personal">
      <section className="archive-dashboard"><Heading title="나의 한탕" to="/my/statistics" label="한탕결산"/>{isLoading?<div className="archive-skeleton"/>:error?<button onClick={()=>refetch()}>내 기록 다시 불러오기</button>:<><p className="archive-record-label">SAUNA ALERT · MY RECORD</p><div className="archive-stats">{stats.slice(0,2).map(([label,n,unit])=><div key={label}><p><b>{n}</b><span>{unit}</span></p><small>{label}</small></div>)}</div><p className="archive-substats">올해 <b>{stats[2][1]}</b>회 <span>·</span> 탕 도면 <b>{stats[3][1]}</b>장</p><div className="archive-personal-links"><Link to="/my/calendar">한탕 일지 →</Link><Link to="/my/wishlist">한탕 계획 →</Link><Link to="/my/plans">나의 탕 도면 →</Link></div></>}</section>
      <section><Heading title="최근 한탕" to="/my/calendar" label="전체 기록"/>{latest.map(v=>{const s=atlas!.byPlaceId.get(v.user_place_id);return s&&<Link key={v.id} className="archive-recent" to={'/my/saunas/'+s.place.id}><time className="archive-date" dateTime={v.visit_date}><small>{v.visit_date.slice(0,4)}</small><b>{v.visit_date.slice(5).replace('-','.')}</b></time><div className="archive-recent-name"><h3>{s.name}</h3><p>{ordinals.get(v.id)}번째 한탕</p></div>{s.avgRating!=null&&<span className="archive-recent-rating">{s.avgRating}탕</span>}<ArrowRight size={16}/></Link>})}{!isLoading&&!error&&!latest.length&&<Link className="archive-empty" to="/visits/new">첫 번째 한탕을 기록해 보세요. →</Link>}</section>
    </div>:<section className="archive-join"><BathSprite name="resting" size={60}/><div><h2>다녀온 탕을 나만의 도감으로</h2><p>한탕의 기억과 공간을 차곡차곡 모아보세요.</p></div><Link to="/auth/signup">시작하기 <ArrowRight size={16}/></Link></section>}
    <section className="archive-section"><Heading title="새롭게 발견된 탕" to="/explore" label="전국한탕"/>{places.isLoading?<div className="archive-skeleton"/>:places.isError?<button onClick={()=>places.refetch()}>목욕탕 다시 불러오기</button>:places.data?.length?<div className={"archive-gallery"+(places.data.length===1?" archive-featured":"")}>{[...places.data].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,4).map(p=><Link key={p.id} to={'/explore/saunas/'+p.id}><div className={"archive-art type-"+p.category}><PlaceTypeArtwork category={p.category} size={120}/></div><div><h3>{p.name}</h3><p>{p.region??p.address??'지역 미등록'} · {categoryLabel(p.category)}</p><small className="archive-place-caption">시설 유형 이미지 · 상세보기 →</small></div></Link>)}</div>:<Link className="archive-empty" to="/saunas/new">새로운 목욕탕을 발견하셨나요? 첫 탕 등록하기 →</Link>}</section>
    <section className="archive-section"><Heading title="탕 도면 아카이브" to="/explore" label="전체 보기"/>{pubs.isLoading?<div className="archive-skeleton"/>:pubs.isError?<button onClick={()=>pubs.refetch()}>도면 다시 불러오기</button>:pubs.data?.length?<div className="archive-gallery archive-plans">{pubs.data.slice(0,3).map(p=><Link key={p.id} to={'/explore/plans/'+p.id}><PlanThumb plan={p.public_canvas_data} title={p.title} className="archive-plan-thumb"/><h3>{p.sauna?.name??p.title}</h3><p>{[p.title,p.floor,p.author?.display_name].filter(Boolean).join(' · ')}</p></Link>)}</div>:<Link className="archive-empty" to="/editor/new"><DraftingCompass size={36}/><span>탕의 구조도 한탕의 기록입니다.<b>첫 탕 도면 만들기 →</b></span></Link>}</section>
    <Link className="archive-explore-link" to="/explore"><Map size={22}/><span>다음 한탕은 어디로?<small>전국한탕 지도에서 목욕탕 찾기</small></span><ArrowRight size={18}/></Link>
    <footer className="archive-footer"><span>SAUNA <b>ALERT</b> · 건전한 한탕주의를 지향합니다.</span><Link to="/my/settings">서비스 정보</Link></footer>
  </div>;
}
