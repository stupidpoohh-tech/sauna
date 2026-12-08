import '@/home.css';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Search, House } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { HomeHeader } from '@/components/layout/AppShell';
import { MyBathTicket } from '@/components/home/MyBathTicket';
import { RatingDisplay } from '@/components/ui';
import { categoryLabel } from '@/components/SaunaBits';

export function HomePage() {
  const navigate=useNavigate(),user=useAuth(s=>s.user);
  const [term,setTerm]=useState('');
  const {atlas,isLoading,error,refetch}=useMyAtlas();
  const places=useQuery({queryKey:['saunas','','home'],queryFn:()=>api.listSaunas({query:'',category:null,order:'recent',limit:4})});
  const visits=user?(atlas?.data.visits.filter(v=>v.visit_date<=atlas.today)??[]):[];
  const latest=[...visits].sort((a,b)=>b.visit_date.localeCompare(a.visit_date)).slice(0,3);
  const totals={visits:visits.length,places:atlas?.summaries.filter(s=>s.visitCount>0).length??0,year:visits.filter(v=>v.visit_date.startsWith(atlas?.today.slice(0,4)??'')).length,plans:atlas?.data.plans.length??0};
  return <div className="ticket-home">
    <HomeHeader/>
    <section className="home-hero"><div className="home-hero-copy"><p>대한민국 목욕탕 아카이브</p><h1>오늘도 <em>한탕</em><br/>하시죠!</h1><p>건전한 한탕주의를<br className="home-mobile-break"/> 지향합니다.</p></div></section>
    <form className="home-search" role="search" onSubmit={e=>{e.preventDefault();navigate('/explore?q='+encodeURIComponent(term.trim()));}}><button type="submit" aria-label="검색"><Search size={21}/></button><input value={term} onChange={e=>setTerm(e.target.value)} aria-label="사우나 검색" placeholder="어느 목욕탕으로 떠나시겠습니까?"/></form>
    <div className="home-personal">
      {user&&isLoading?<div className="home-ticket-skeleton" role="status" aria-label="나의 한탕 불러오는 중"/>:user&&error?<div className="home-ticket-error"><p>기록을 불러오지 못했습니다.</p><button onClick={()=>refetch()}>다시 시도</button></div>:<MyBathTicket totals={user?totals:null}/>}
      {user&&<section className="home-recent-section"><div className="home-section-heading"><h2>최근 한탕</h2><Link to="/my/calendar">전체 기록</Link></div>
        {isLoading?<div className="home-recent-skeleton" role="status" aria-label="최근 한탕 불러오는 중"/>:error?null:latest.length?<ul className="home-recent-list">{latest.map(v=>{const s=atlas!.byPlaceId.get(v.user_place_id);return s&&<li key={v.id}><Link className="home-recent-row" to={'/my/saunas/'+s.place.id}><time className="home-date" dateTime={v.visit_date}><small>{v.visit_date.slice(0,4)}</small><b>{v.visit_date.slice(5).replace('-','.')}</b></time><div className="home-recent-name"><h3>{s.name}</h3><p>누적 {s.visitCount}회</p></div><RatingDisplay value={s.avgRating} compact/></Link></li>})}</ul>:<p className="home-empty-note">아직 방문 기록이 없습니다.</p>}
      </section>}
    </div>
    {(places.isLoading||places.isError||!!places.data?.length)&&<section className="home-discovery"><h2>새롭게 발견된 탕</h2>{places.isLoading?<div className="home-places-skeleton" role="status" aria-label="목욕탕 불러오는 중"/>:places.isError?<button onClick={()=>places.refetch()}>목욕탕 다시 불러오기</button>:<div className={'home-place-gallery'+(places.data!.length===1?' home-place-featured':'')}>{places.data!.map(p=><Link key={p.id} to={'/explore/saunas/'+p.id} className="home-place-card"><div className={'home-place-art type-'+p.category}><PlaceTypeArtwork category={p.category} size={places.data!.length===1?76:104}/></div><div className="home-place-copy"><h3>{p.name}</h3><p>{p.region??p.address??'지역 미등록'}</p><small>{categoryLabel(p.category)}</small></div></Link>)}</div>}</section>}
    <footer className="creator-footer"><a href="https://dada-town.com/" target="_blank" rel="noopener noreferrer"><House size={16} aria-hidden="true"/><span>만든사람</span></a></footer>
  </div>;
}
