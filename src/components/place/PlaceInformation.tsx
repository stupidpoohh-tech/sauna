import { useState } from 'react';
import { Link } from 'react-router';
import { Pencil } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { OPERATING_LABEL, type Sauna } from '@/lib/types';
import type { PlaceSummary } from '@/lib/domain/places';
import { facilitySummary } from '@/lib/floorplan/ops';
import type { PlanData } from '@/lib/floorplan/types';
import { getModule } from '@/lib/floorplan/modules';
import { facilityArt } from '@/components/plan/facilityArt';
import { AtlasMap } from '@/components/map/AtlasMap';
import { formatDotDate } from '@/lib/domain/dates';
import { AMENITIES, MENU_CATEGORIES, PRICE_UNIT_LABEL, RESERVATION_LABEL, SCOPE_LABEL, VENDOR_LABEL, amountText, foodState, hoursDisplay, type HoursRow, type HoursScope, type MenuCategory, type MenuRow, type PlaceInfo, type PriceRow } from '@/lib/placeInfo';
import { LoadingBlock } from '@/components/ui';
import { cn } from '@/lib/cn';

/** 장소 정보 바로 수정: 해당 구역 편집 탭으로 이동합니다. 로그인 전이면 로그인 후 돌아옵니다(편집 화면 라우트에서 처리). */
export function EditPencil({ saunaId, tab, label }: { saunaId: string; tab: 'basic' | 'status' | 'hours' | 'prices' | 'menus'; label: string }) {
  return (
    <Link to={`/explore/saunas/${saunaId}/edit?tab=${tab}`} className="place-edit-pencil" aria-label={`${label} 수정`} title={`${label} 수정`} data-testid={`edit-${tab}`}>
      <Pencil aria-hidden />
    </Link>
  );
}

export function FacilitySummary({ plan, source }: { plan: PlanData; source: string }) {
  const facilities = facilitySummary(plan.objects);
  if (!facilities.length) return null;
  return (
    <section className="place-facilities">
      <h2>시설 구성</h2>
      <ul data-testid="facility-summary">
        {facilities.map((f) => {
          const object = plan.objects.find((o) => o.subtype === f.key);
          const art = object && facilityArt(object, getModule(object.subtype));
          return (
            <li key={f.key}>
              {art && <img src={`/editor/${art}.webp`} alt="" />}
              <span>{f.label}</span>
              <small>{f.count}개</small>
            </li>
          );
        })}
      </ul>
      <p className="place-hint">{source} · 실제 시설과 다를 수 있습니다.</p>
    </section>
  );
}

export const EMPTY_INFO: PlaceInfo = { hours: [], prices: [], menus: [] };
export function usePlaceInfo(id: string | null | undefined) {
  return useQuery({ queryKey: ['placeInfo', id], queryFn: () => api.getPlaceInfo(id!), enabled: !!id, staleTime: 60_000 });
}

/** 운영시간: 오늘을 먼저, 매일 같으면 한 줄, 다르면 요일별 펼침 */
function HoursBlock({ hours, scope, rules, testId }: { hours: HoursRow[]; scope: HoursScope; rules: string[]; testId?: string }) {
  const [open, setOpen] = useState(false);
  const d = hoursDisplay(hours, scope, rules);
  if (!d.any) return null;
  return (
    <div className="place-hours" data-testid={testId}>
      <p>
        {d.uniform ? <span className="place-hours-when">매일</span> : <span className="place-hours-when">{d.todayLabel}</span>}
        <b className="num">{d.today ?? (d.uniform ? '' : '운영시간 미등록')}</b>
      </p>
      {!d.uniform && d.groups.length > 0 && (
        <>
          <button type="button" className="place-hours-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '요일별 운영시간 접기' : '요일별 운영시간 보기'}
          </button>
          {open && (
            <ul className="place-hours-week" data-testid="hours-week">
              {d.groups.map((g) => (
                <li key={g.days}>
                  <span>{g.days}</span>
                  <span className="num">{g.text}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** RETRO BATHHOUSE PRICE LIST: 목욕권 요금표 */
export function PriceTicket({ prices, verifiedAt, saunaId }: { prices: PriceRow[]; verifiedAt: string | null; saunaId?: string }) {
  if (!prices.length) return null;
  // 세신·마사지 등 부가 서비스(회 단위)는 절취선 아래로
  const main = prices.filter((p) => p.unit !== 'session');
  const extra = prices.filter((p) => p.unit === 'session');
  const dates = [...new Set(prices.map((p) => p.verified_at).filter(Boolean))].sort();
  const checked = dates.at(-1) ?? verifiedAt;
  const Row = ({ p }: { p: PriceRow }) => {
    const unit = p.unit === 'person' || p.unit === 'session' ? null : p.usage_time ?? PRICE_UNIT_LABEL[p.unit];
    const sub = [p.condition, p.unit === 'person' ? p.usage_time : null, p.notes].filter(Boolean).join(' · ');
    return (
      <li className={cn(p.is_representative && 'is-rep')}>
        <div>
          <span className="price-name">{p.name}</span>
          {sub && <small>{sub}</small>}
        </div>
        <span className="price-amount num">
          {amountText(p) ?? <span className="price-unknown">가격 미확인</span>}
          {unit && amountText(p) && <small> / {unit}</small>}
        </span>
      </li>
    );
  };
  return (
    <section className={cn('price-ticket', prices.length === 1 && 'is-compact')} aria-labelledby="price-ticket-title" data-testid="price-ticket">
      <p className="ticket-label">SAUNA ALERT · PRICE LIST</p>
      <h2 id="price-ticket-title">목욕권 요금표</h2>
      {saunaId && <EditPencil saunaId={saunaId} tab="prices" label="요금표" />}
      <ul>{main.map((p) => <Row key={p.id ?? p.name} p={p} />)}</ul>
      {extra.length > 0 && (
        <>
          {main.length > 0 && <div className="price-ticket-cut" aria-hidden />}
          <ul>{extra.map((p) => <Row key={p.id ?? p.name} p={p} />)}</ul>
        </>
      )}
      {checked && <p className="price-ticket-foot num">정보 확인일 {formatDotDate(checked)}</p>}
    </section>
  );
}

export function PlaceInformation({ sauna: s, summary }: { sauna: Sauna | null; summary?: PlaceSummary }) {
  const shared = useQuery({ queryKey: ['sharedPlans', s?.id], queryFn: () => api.listSharedPlans(s!.id), enabled: !!s });
  const info = usePlaceInfo(s?.id);
  const publicPlan = shared.data?.find((p) => p.canvas_data.objects.length > 0);
  if (!s)
    return (
      <div className="place-information">
        <div>
          <h2>이용 정보</h2>
          <p className="place-hint">위치 확인 전인 개인 장소입니다. 공개 장소 정보가 없습니다.</p>
          {summary?.plans[0] && <FacilitySummary plan={summary.plans[0].canvas_data} source={`나의 비공개 작업 데이터 ‘${summary.plans[0].title}’ 기준 · 본인에게만 표시`} />}
        </div>
      </div>
    );
  const data = info.data ?? EMPTY_INFO;
  const rules = s.closure_rules ?? [];
  const main = hoursDisplay(data.hours, 'main', rules);
  const amen = AMENITIES.filter(([k]) => s[k] === 'yes');
  const address = [s.address, s.detail_address].filter(Boolean).join(' ');
  const links = [
    s.website && { href: s.website, label: '홈페이지' },
    s.instagram_url && { href: s.instagram_url, label: '인스타그램' },
    s.external_place_url && { href: s.external_place_url, label: '외부 지도' },
  ].filter(Boolean) as { href: string; label: string }[];
  const otherScopes = (['jjimjil'] as HoursScope[]).filter((sc) => hoursDisplay(data.hours, sc).any);
  return (
    <div className="place-information" data-testid="place-information">
      <div className={cn("place-info-primary", data.prices.length > 0 && "has-prices")}>
        <div className="place-basic-info">
        <div className="place-edit-head">
          <h2>이용 정보</h2>
          <EditPencil saunaId={s.id} tab="hours" label="이용 정보" />
        </div>
        {info.isLoading ? (
          <LoadingBlock className="min-h-24" />
        ) : (
          <dl className="place-info-list">
            <div>
              <dt>운영시간</dt>
              <dd>
                {main.any ? (
                  <HoursBlock hours={data.hours} scope="main" rules={rules} testId="hours-main" />
                ) : s.opening_hours ? (
                  <>
                    {s.opening_hours}
                    <small className="place-info-sub">등록 당시 입력된 안내입니다. 영업 중 판정에는 쓰지 않습니다.</small>
                  </>
                ) : (
                  <span className="text-mute">운영시간 미등록</span>
                )}
              </dd>
            </div>
            {main.lastAdmission && (
              <div>
                <dt>마지막 입장</dt>
                <dd className="num">{main.lastAdmission}</dd>
              </div>
            )}
            {main.closures && (
              <div>
                <dt>정기휴무</dt>
                <dd>{main.closures}</dd>
              </div>
            )}
            {otherScopes.map((sc) => (
              <div key={sc}>
                <dt>{SCOPE_LABEL[sc]}</dt>
                <dd>
                  <HoursBlock hours={data.hours} scope={sc} rules={rules} />
                </dd>
              </div>
            ))}
            {s.hours_notes && (
              <div>
                <dt>운영 안내</dt>
                <dd className="whitespace-pre-line">{s.hours_notes}</dd>
              </div>
            )}
            {s.operating_status !== 'operating' && (
              <div>
                <dt>운영 상태</dt>
                <dd className="text-danger">{OPERATING_LABEL[s.operating_status]}</dd>
              </div>
            )}
            <div>
              <dt>주소</dt>
              <dd>{address || <span className="text-mute">주소 미등록</span>}</dd>
            </div>
            {s.phone && (
              <div>
                <dt>연락처</dt>
                <dd>
                  <a href={`tel:${s.phone.replace(/[^\d+]/g, '')}`} className="num">
                    {s.phone}
                  </a>
                </dd>
              </div>
            )}
            {s.reservation_policy && s.reservation_policy !== 'unknown' && (
              <div>
                <dt>예약</dt>
                <dd data-testid="reservation">{RESERVATION_LABEL[s.reservation_policy]}</dd>
              </div>
            )}
            {!data.prices.length && s.admission_fee && (
              <div>
                <dt>이용요금</dt>
                <dd>
                  {s.admission_fee}
                  <small className="place-info-sub">등록 당시 입력된 안내입니다.</small>
                </dd>
              </div>
            )}
            {s.information_notes && (
              <div>
                <dt>이용 안내</dt>
                <dd className="whitespace-pre-line">{s.information_notes}</dd>
              </div>
            )}
          </dl>
        )}
        </div>
        <PriceTicket prices={data.prices} verifiedAt={s.last_verified_at} saunaId={s.id} />
        {amen.length > 0 && (
          <section className="place-amenities">
            <div className="place-edit-head">
              <h2>편의시설</h2>
              <EditPencil saunaId={s.id} tab="status" label="편의시설" />
            </div>
            <ul data-testid="amenity-tags">
              {amen.map(([k, label]) => (
                <li key={k}>{label}</li>
              ))}
            </ul>
          </section>
        )}
        {links.length > 0 && (
          <section className="place-links">
            <div className="place-edit-head">
              <h2>홈페이지 및 관련 링크</h2>
              <EditPencil saunaId={s.id} tab="basic" label="링크" />
            </div>
            <ul>
              {links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} target="_blank" rel="noreferrer">
                    {l.label} ↗
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {(s.last_verified_at || s.information_source) && (
          <p className="place-verified" data-testid="verified-at">
            {s.last_verified_at && <>정보 확인일 {formatDotDate(s.last_verified_at)}</>}
            {s.last_verified_at && s.information_source && ' · '}
            {s.information_source && <>출처 {s.information_source}</>}
          </p>
        )}
        <p className="place-hint">등록된 정보 기준이며 실제 운영·요금과 다를 수 있습니다. 방문 전 확인을 권장합니다.</p>
        {publicPlan ? (
          <FacilitySummary plan={publicPlan.canvas_data} source={`공동 도면 ${publicPlan.floor} ${publicPlan.version}판 기준 · 검수된 시설 정보가 아닙니다`} />
        ) : (
          summary?.plans[0] && <FacilitySummary plan={summary.plans[0].canvas_data} source={`나의 비공개 작업 데이터 ‘${summary.plans[0].title}’ 기준 · 본인에게만 표시`} />
        )}
      </div>
      {s.latitude != null && s.longitude != null && (
        <section>
          <h2>찾아가는 길</h2>
          <div className="place-location-map">
            <AtlasMap points={[{ id: s.id, lat: s.latitude, lng: s.longitude, title: s.name }]} selectedId={s.id} variant="public" onSelect={() => {}} />
          </div>
          <p className="place-hint">{s.address}</p>
          {s.external_place_url && (
            <a href={s.external_place_url} target="_blank" rel="noreferrer">
              외부 지도에서 보기 ↗
            </a>
          )}
        </section>
      )}
    </div>
  );
}

/** 한탕 매점: 실제 등록된 메뉴만 표시합니다(가상의 기본 메뉴를 만들지 않음). */
export function FoodBoard({ sauna: s }: { sauna: Sauna }) {
  const info = usePlaceInfo(s.id);
  const [cat, setCat] = useState<MenuCategory | 'all'>('all');
  if (info.isLoading) return <LoadingBlock />;
  const data = info.data ?? EMPTY_INFO;
  const live = data.menus.filter((m) => m.availability !== 'ended');
  const state = foodState(s, data.menus);
  const cats = MENU_CATEGORIES.filter(([c]) => live.some((m) => m.category === c));
  const showFilter = live.length > 6 && cats.length > 1;
  const visible = cat === 'all' ? live : live.filter((m) => m.category === cat);
  const vendorHours = (['restaurant', 'snack_bar'] as const).map((sc) => ({ sc, d: hoursDisplay(data.hours, sc) })).filter((x) => x.d.any);
  const vendors = [s.restaurant === 'yes' && '식당', s.snack_bar === 'yes' && '매점'].filter(Boolean).join(' · ');
  return (
    <div className="food-tab" data-testid="food-tab" data-state={state}>
      {state === 'menus' ? (
        <section className="food-board" aria-labelledby="food-board-title">
          <p className="ticket-label">SAUNA ALERT · SNACK BAR</p>
          <h2 id="food-board-title">한탕 매점</h2>
          <EditPencil saunaId={s.id} tab="menus" label="매점 메뉴" />
          {vendors && <p className="food-vendors">{vendors} 운영</p>}
          {showFilter && (
            <div className="food-cats no-scrollbar" role="group" aria-label="메뉴 분류">
              {[['all', '전체'] as const, ...cats].map(([c, label]) => (
                <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="food-groups">
          {MENU_CATEGORIES.filter(([c]) => visible.some((m) => m.category === c)).map(([c, label]) => (
            <div key={c} className="food-group">
              <h3>{label}</h3>
              <ul>
                {visible.filter((m) => m.category === c).map((m) => (
                  <MenuLine key={m.id ?? m.name} m={m} />
                ))}
              </ul>
            </div>
          ))}
          </div>
          {vendorHours.length > 0 && (
            <div className="food-hours">
              {vendorHours.map(({ sc, d }) => (
                <p key={sc}>
                  <span>{SCOPE_LABEL[sc]} 운영시간</span>
                  <b className="num">{d.uniform ? d.today : `${d.todayLabel} ${d.today ?? '미등록'}`}</b>
                </p>
              ))}
            </div>
          )}
          <p className="food-foot">등록된 메뉴 기준이며 실제 판매 메뉴·가격과 다를 수 있습니다.</p>
        </section>
      ) : (
        <div className="place-empty">
          <h2>{state === 'vendor_no_menu' ? `${vendors}이 있습니다` : state === 'no_vendor' ? '등록된 식당·매점이 없습니다' : '먹거리 정보가 아직 등록되지 않았습니다'}</h2>
          <p>{state === 'vendor_no_menu' ? '판매 메뉴와 가격은 아직 등록되지 않았습니다.' : state === 'no_vendor' ? '이 장소에는 식당과 매점이 없는 것으로 확인되었습니다.' : '식당·매점 운영 여부와 메뉴가 확인되면 이곳에 표시됩니다.'}</p>
          {vendorHours.map(({ sc, d }) => (
            <p key={sc} className="place-hint">
              {SCOPE_LABEL[sc]} 운영시간 {d.uniform ? d.today : `${d.todayLabel} ${d.today ?? '미등록'}`}
            </p>
          ))}
          {state !== 'no_vendor' && (
            <Link to={`/explore/saunas/${s.id}/edit?tab=menus`} className="place-edit-cta" data-testid="edit-menus-empty">
              <Pencil aria-hidden /> 먹거리 정보 입력하기
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function MenuLine({ m }: { m: MenuRow }) {
  const price = amountText(m);
  const sub = [m.vendor_type ? VENDOR_LABEL[m.vendor_type] : null, m.sale_hours, m.notes, m.availability === 'unknown' ? '판매 여부 미확인' : null].filter(Boolean).join(' · ');
  return (
    <li>
      <div>
        <span className="menu-name">
          {m.name}
          {m.unit_label && <small> {m.unit_label}</small>}
        </span>
        {sub && <small className="menu-sub">{sub}</small>}
      </div>
      <span className="menu-price num">{price ?? <span className="price-unknown">가격 미확인</span>}</span>
    </li>
  );
}
