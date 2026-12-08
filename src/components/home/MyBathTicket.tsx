import { Link } from 'react-router';
export interface BathTotals { visits:number; places:number; year:number; plans:number }
export function MyBathTicket({totals}:{totals:BathTotals|null}) {
  return <Link className="bath-ticket" to={totals?'/my/statistics':'/auth/login?next=%2F'} aria-label={totals?'나의 한탕 목욕권 · 한탕결산 보기':'로그인하고 나의 한탕 기록 보기'}>
    <p className="ticket-label">SAUNA ALERT · MY RECORD</p>
    <h2>나의 한탕</h2>
    <span className="ticket-stamp" aria-hidden="true"><span>한탕<br/>주의자</span></span>
    {totals?<>
      <div className="ticket-primary-stats">
        {[[totals.visits,'회','누적 한탕'],[totals.places,'곳','발견한 탕']].map(([value,unit,label])=><div key={label}><p><strong className={String(value).length>6?'ticket-large-number':''}>{Number(value).toLocaleString('ko-KR')}</strong><span>{unit}</span></p><small>{label}</small></div>)}
      </div>
      <div className="ticket-perforation" aria-hidden="true"/>
      <div className="ticket-secondary"><span>올해 <b>{totals.year.toLocaleString('ko-KR')}</b>회</span><span>탕 도면 <b>{totals.plans.toLocaleString('ko-KR')}</b>장</span></div>
    </>:<><p className="ticket-guest">로그인하고 나의 한탕을 기록하세요.</p><div className="ticket-perforation" aria-hidden="true"/><span className="ticket-login">로그인</span></>}
  </Link>;
}
