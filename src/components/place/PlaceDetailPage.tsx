import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Check, EyeOff, MoreHorizontal, Pencil, Plus, Share2, Star } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { SaunaIllustration } from '@/components/SaunaIllustration';
import { categoryLabel, FeatureTags, OperatingTag } from '@/components/SaunaBits';
import { Button, ButtonLink, ConfirmDialog, EmptyState, ErrorState, IconButton, LoadingBlock, Sheet } from '@/components/ui';
import { ReportSheet, SuggestSheet } from '@/components/SharedSheets';
import { EditPlaceSheet } from './EditPlaceSheet';
import { MyPlaceOverview } from './MyPlaceOverview';
import { FoodBoard, PlaceInformation } from './PlaceInformation';
import { FloorplanGallery } from './FloorplanGallery';
import { SaunaReviews } from '@/components/social/Reviews';
import { PublicScore } from '@/components/social/bits';
import { useDocumentTitle } from '@/lib/seo/title';
import { saunaTitle } from '@/lib/seo/meta';
import './place-detail.css';

// 진입 경로별 기본 탭: 도감·MY(개인 장소 경로) → 나의 한탕, 홈·탕방 장소 카드·직접 접속·비로그인 → 정보, 탕방 한줄평 → ?tab=reviews, 공개 도면 → ?tab=plans
const TABS = [{id:'info',label:'정보'},{id:'food',label:'먹거리'},{id:'reviews',label:'한줄평'},{id:'plans',label:'탕 도면'},{id:'my',label:'나의 한탕'}];
export function PlaceDetailPage({personal=false}:{personal?:boolean}) {
  const {userPlaceId='',saunaId=''}=useParams();
  const user=useAuth(s=>s.user);
  const my=useMyAtlas();
  // Never consume a previous account's cached atlas after logout.
  const summary=user ? personal ? my.atlas?.byPlaceId.get(userPlaceId) : my.atlas?.summaries.find(s=>s.place.sauna_id===saunaId) : undefined;
  const id=personal ? summary?.place.sauna_id : saunaId;
  const q=useQuery({queryKey:['sauna',id],queryFn:()=>api.getSauna(id!),enabled:!!id});
  const admin=useQuery({queryKey:['isAdmin',user?.id],queryFn:()=>api.isAdmin(),enabled:!!user});
  const navigate=useNavigate();
  const [params,setParams]=useSearchParams();
  const [menu,setMenu]=useState(false),[edit,setEdit]=useState(false),[remove,setRemove]=useState(false),[suggest,setSuggest]=useState(false),[report,setReport]=useState(false);
  const available=TABS.filter(t=>id || (t.id!=='reviews'&&t.id!=='food'));
  const requested=params.get('tab');
  const tab=available.some(t=>t.id===requested) ? requested! : personal&&user?'my':'info';
  const s=q.data ?? summary?.sauna;
  const name=summary?.name ?? s?.name ?? '';
  // 공개 상세만 탭 제목을 장소 공개 이름으로(개인 별칭은 쓰지 않음). 서버 초기 HTML과 같은 규칙입니다.
  useDocumentTitle(!personal&&q.data ? saunaTitle(q.data) : null);
  const newVisit=summary?`/visits/new?place=${summary.place.id}`:`/visits/new?sauna=${id}`;
  const login=(to:string)=>navigate(user?to:`/auth/login?next=${encodeURIComponent(to)}`);
  const wish=useMyMutation(async()=>{
    if(summary?.wishlist) return api.deleteWishlist(summary.wishlist.id);
    const placeId=summary?.place.id ?? (await api.ensurePlaceForSauna(id!)).id;
    return api.createWishlist({user_place_id:placeId});
  },{success:summary?.wishlist?'한탕 계획을 취소했습니다.':'한탕 계획에 저장했습니다.'});
  const toggleWish=()=>user?wish.mutate(undefined):login(location.pathname+location.search);
  const fav=useMyMutation(()=>api.updatePlace(summary!.place.id,{is_favorite:!summary!.isFavorite}),{success:'즐겨찾기를 변경했습니다.'});
  const hide=useMyMutation(()=>api.updatePlace(summary!.place.id,{hidden_from_profile:!summary!.place.hidden_from_profile}),{success:summary?.place.hidden_from_profile?'공개 프로필에 이 장소를 다시 표시합니다.':'공개 프로필에서 이 장소를 숨겼습니다. 공개한 한줄평·도면은 목욕탕 상세에 계속 보입니다.'});
  const del=useMyMutation(()=>api.deletePlace(summary!.place.id),{success:'장소와 관련 기록을 삭제했습니다.',onSuccess:()=>navigate('/my/collection',{replace:true})});
  const share=async()=>{if(!id)return;const url=new URL(`/explore/saunas/${id}?tab=${tab==='my'?'info':tab}`,location.origin).href;try{if(navigator.share)await navigator.share({title:name,url});else{await navigator.clipboard.writeText(url);toast.show('공개 장소 링크를 복사했습니다.');}}catch(e){if((e as Error).name!=='AbortError')toast.error(e)}};
  if(personal&&my.isLoading || !personal&&q.isLoading)return <LoadingBlock/>;
  if(personal&&my.error)return <ErrorState error={my.error} onRetry={()=>my.refetch()}/>;
  if(!personal&&q.error)return <ErrorState error={q.error} onRetry={()=>q.refetch()}/>;
  if(personal&&!summary || !personal&&!s)return <EmptyState title="장소를 찾을 수 없습니다" action={<ButtonLink to="/">홈으로</ButtonLink>}/>;
  const visits=summary?my.atlas!.data.visits.filter(v=>v.user_place_id===summary.place.id&&v.visit_date<=my.atlas!.today):[];
  return <article className="place-detail">
    <nav className="place-global" aria-label="주 메뉴"><Link to="/"><img src="/brand-logo.webp" alt="한탕주의보" width={564} height={188}/></Link><div>{[['/','홈'],['/discover','탕방'],['/my/collection','한탕 도감'],['/visits/new','한탕 완료'],['/my','MY']].map(([to,label])=><NavLink key={to} to={to} end>{label}</NavLink>)}</div>{user?<span aria-hidden="true"/>:<Link to={`/auth/login?next=${encodeURIComponent(location.pathname)}`}>로그인</Link>}</nav>
    <div className="place-toolbar"><IconButton label="뒤로" onClick={()=>window.history.state?.idx>0?navigate(-1):navigate(personal?'/my/collection':'/')}><ArrowLeft size={20}/></IconButton><p className="place-breadcrumb"><Link to={personal?'/my/collection':'/'}>{personal?'한탕 도감':'홈'}</Link><span>/</span>{name}</p><div className="place-toolbar-actions">{s&&id&&<IconButton label="장소 정보 수정" onClick={()=>login(`/explore/saunas/${id}/edit`)} data-testid="toolbar-place-edit"><Pencil size={20}/></IconButton>}<IconButton label={summary?.wishlist?'한탕 계획 취소':'한탕 계획 저장'} onClick={toggleWish} disabled={wish.isPending||!!user&&(my.isLoading||!!my.error)} active={!!summary?.wishlist}><Bookmark size={20} fill={summary?.wishlist?'currentColor':'none'}/></IconButton><IconButton label="더보기" onClick={()=>setMenu(true)}><MoreHorizontal size={22}/></IconButton></div></div>
    <header className="place-hero"><div className="place-artwork">{summary?.collectionNumber&&<span className="place-number">NO. {String(summary.collectionNumber).padStart(3,'0')}</span>}<SaunaIllustration id={id} name={name} category={s?.category??summary?.category} size={320} detail/></div>
      <div className="place-summary"><p className="place-category">{categoryLabel(s?.category??summary?.category)}</p><h1>{name}</h1>{s&&<OperatingTag status={s.operating_status}/>}{s&&<FeatureTags s={s} className="place-feature-tags"/>}<p className="place-address">{s?.address??summary?.region??'주소 미등록'}</p>{q.data&&q.data.review_count>0&&<p className="place-public-score" data-testid="public-score"><PublicScore avg={q.data.avg_rating} count={q.data.review_count}/> <span className="text-mute">평균 평점</span></p>}
      {summary&&summary.visitCount>0&&<p className="place-collected"><Check size={15}/> 수집 완료 · {summary.visitCount}회 한탕</p>}
      <div className="place-actions"><Button variant="primary" onClick={()=>login(newVisit)}><Plus size={18}/> 한탕 완료</Button><Button onClick={toggleWish} disabled={!!user&&(my.isLoading||!!my.error)} loading={wish.isPending}>{summary?.wishlist?<Check size={16}/>:<Bookmark size={16}/>} {summary?.wishlist?'계획 저장됨':'한탕 계획'}</Button></div>
      {summary?.wishlist&&<p className="place-hint">{summary.wishlist.planned_date??'날짜 미정'} · 다시 누르면 계획이 취소됩니다.</p>}
      {summary&&!summary.hasLocation&&<p className="place-hint">위치가 확인되지 않은 개인 장소입니다. 주소를 검색해 고르면 지도에서 바로 확인할 수 있고, 방문 기록·한탕 계획·평면도는 그대로 유지됩니다. <Link to={`/saunas/new?place=${summary.place.id}`} data-testid="confirm-location">주소로 위치 확인하기 →</Link> · <Link to="/my/locations">미확인 장소 한꺼번에 등록 →</Link></p>}
      </div></header>
    <div className="place-tabs" role="tablist" aria-label="목욕탕 상세 정보">{available.map(t=><button key={t.id} id={`place-tab-${t.id}`} type="button" role="tab" aria-selected={tab===t.id} aria-controls="place-panel" tabIndex={tab===t.id?0:-1} onKeyDown={e=>{const i=available.findIndex(x=>x.id===t.id);const next=e.key==='ArrowRight'?(i+1)%available.length:e.key==='ArrowLeft'?(i+available.length-1)%available.length:e.key==='Home'?0:e.key==='End'?available.length-1:-1;if(next>=0){e.preventDefault();setParams(p=>{p.set('tab',available[next].id);return p},{preventScrollReset:true});document.getElementById('place-tab-'+available[next].id)?.focus();}}} onClick={()=>setParams(p=>{p.set('tab',t.id);return p},{preventScrollReset:true})}>{t.label}</button>)}</div>
    <div className="place-panel" id="place-panel" role="tabpanel" aria-labelledby={`place-tab-${tab}`}>
      {tab==='my'&&(user&&my.isLoading?<LoadingBlock/>:user&&my.error?<ErrorState error={my.error} onRetry={()=>my.refetch()}/>:summary&&summary.visitCount>0?<MyPlaceOverview s={summary} visits={visits} onEdit={()=>setEdit(true)}/>:<div className="place-empty"><h2>{user?'아직 한탕하지 않은 목욕탕입니다.':'나의 한탕을 기록해 보세요.'}</h2><p>{user?'첫 방문을 기록하고 나의 한탕 도감에 추가해 보세요.':'로그인하면 방문 기록과 나만의 평점을 모을 수 있습니다.'}</p><Button variant="primary" onClick={()=>login(newVisit)}>{user?'＋ 첫 한탕 기록하기':'로그인하고 기록하기'}</Button></div>)}
      {tab==='info'&&(q.isLoading?<LoadingBlock/>:q.error?<ErrorState error={q.error} onRetry={()=>q.refetch()}/>:<PlaceInformation sauna={s??null} summary={summary}/>)}
      {tab==='food'&&s&&<FoodBoard sauna={s}/>}
      {tab==='reviews'&&id&&<SaunaReviews key={id} saunaId={id} avg={q.data?.avg_rating} count={q.data?.review_count??0} summary={summary}/>}
      {tab==='plans'&&<FloorplanGallery saunaId={id??null} summary={summary} onCreate={()=>login(summary?`/editor/new?place=${summary.place.id}`:`/editor/new?sauna=${id}`)}/>}
    </div>
    <Sheet open={menu} onClose={()=>setMenu(false)} title={name}><div className="place-menu">
      {id&&<button onClick={share}><Share2 size={16}/> 장소 공유</button>}
      {s&&id&&(user?<Link to={`/explore/saunas/${id}/edit`} data-testid="place-edit">장소 정보 수정 (운영시간·요금·시설·먹거리)</Link>:<button onClick={()=>{setMenu(false);login(`/explore/saunas/${id}/edit`)}} data-testid="place-edit">장소 정보 수정 (로그인 필요)</button>)}
      {s&&<button onClick={()=>{setMenu(false);user?setSuggest(true):login(location.pathname)}}>이름·주소 수정 제안</button>}
      {s&&<button onClick={()=>{setMenu(false);user?setReport(true):login(location.pathname)}}>부정확한 정보 신고</button>}
      {summary&&<><button data-testid="favorite-toggle" onClick={()=>fav.mutate(undefined)}><Star size={16}/> {summary.isFavorite?'즐겨찾기 해제':'즐겨찾기'}</button><button onClick={()=>{setMenu(false);setEdit(true)}}>개인 정보 편집 (이름·유형·메모)</button>{summary.place.sauna_id&&<button data-testid="hide-from-profile" onClick={()=>{setMenu(false);hide.mutate(undefined)}}><EyeOff size={16}/> {summary.place.hidden_from_profile?'공개 프로필에 이 장소 다시 표시':'공개 프로필에서 이 장소 숨기기'}</button>}<Link to={`/saunas/new?place=${summary.place.id}`}>{id?'다른 지점으로 위치 다시 확인':'위치 확인하기'}</Link><button className="text-danger" onClick={()=>{setMenu(false);setRemove(true)}}>장소와 모든 기록 삭제</button></>}
      {admin.data&&id&&<Link to={`/admin/places/${id}`} data-testid="admin-place-edit">장소 정보 관리(관리자)</Link>}{admin.data&&<Link to="/admin/illustrations">대표 외관 일러스트 관리</Link>}
    </div></Sheet>
    {summary&&<><EditPlaceSheet key={summary.place.id} open={edit} onClose={()=>setEdit(false)} s={summary}/><ConfirmDialog open={remove} onClose={()=>setRemove(false)} title="이 장소를 삭제할까요?" body={`방문 기록 ${summary.visitCount}건, 개인 도면 ${summary.plans.length}개와 계획이 함께 삭제됩니다. 공개 도면은 별도로 공개 취소할 수 있습니다.`} confirmLabel="삭제" danger loading={del.isPending} onConfirm={()=>del.mutate(undefined)}/></>}
    {user&&s&&<SuggestSheet open={suggest} onClose={()=>setSuggest(false)} sauna={s}/>}{user&&id&&<ReportSheet open={report} onClose={()=>setReport(false)} target="sauna" targetId={id} title="장소 정보 신고"/>}
  </article>;
}
