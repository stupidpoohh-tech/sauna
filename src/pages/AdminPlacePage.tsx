/**
 * 장소 정보 편집
 *  - 관리자: /admin/places, /admin/places/:saunaId — 탭: 기본 정보 / 시설·편의 / 운영시간 / 이용 요금 / 먹거리 / JSON 입력 / 변경 이력
 *  - 로그인 사용자: /explore/saunas/:saunaId/edit — JSON 입력·변경 이력을 뺀 같은 폼. 이름·주소·지도 위치는 바꿀 수 없습니다.
 *  - 모든 탭은 같은 저장 함수(api.savePlaceInfo → save_place_info)를 씁니다. 저장은 바로 반영되고,
 *    서버가 저장 전후 상태를 변경 기록으로 남깁니다. 관리자는 변경 이력에서 기록을 보고 되돌립니다.
 *  - 대표 그림은 이 화면에서 다루지 않습니다(관리자 전용 /admin/illustrations).
 *  - 확인된 정보만 입력하면 됩니다. 미확인 항목을 채우지 않아도 저장됩니다.
 *  - 폼의 요금·메뉴 목록은 화면에 보이는 목록이 전체이므로 replace로 저장합니다(지운 행은 저장 시 삭제, 저장 전 확인).
 *  - JSON은 검증 → 대상 확인 → 변경 전후 비교 → 확인 → 저장 순서이며, 목록은 기본 병합입니다.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, EyeOff, Plus, Trash2 } from 'lucide-react';
import { api, type SaunaImpact } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { OPERATING_LABEL, type Category, type Sauna, type SaunaDirectoryRow } from '@/lib/types';
import {
  AMENITIES,
  AVAILABILITY_LABEL,
  DAYS,
  DAY_LABEL,
  FEATURES,
  MENU_CATEGORIES,
  PRICE_PRESETS,
  PRICE_UNIT_LABEL,
  RESERVATION_LABEL,
  SCOPE_LABEL,
  TRI_LABEL,
  VENDOR_LABEL,
  REVISION_SECTION_LABEL,
  amountText,
  consistencyWarnings,
  emptyDay,
  hoursModelToRows,
  rowsToHoursModel,
  validatePayload,
  UNKNOWN_INFO,
  type Day,
  type HoursModel,
  type HoursScope,
  type MenuCategory,
  type MenuRow,
  type PlaceInfo,
  type PlaceInfoPayload,
  type PlaceRevision,
  type PriceRow,
  type StatusKey,
  type Tri,
  type VendorType,
} from '@/lib/placeInfo';
import { diffPayload, parsePlaceJson, revisionDiff, sampleJson, type DiffRow, type ParsedPlaceJson } from '@/lib/placeJson';
import { regionFromAddress } from '@/lib/domain/normalize';
import { todayLocal } from '@/lib/domain/dates';
import { AddressLocator, emptyDraft, type LocationDraft } from '@/components/location/AddressLocator';
import { Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingBlock, Notice, PageHeader, Segmented, Select, Textarea } from '@/components/ui';
import { saunaRegion } from '@/components/SaunaBits';
import { useDebounced } from '@/hooks/useDebounced';
import { cn } from '@/lib/cn';

const TABS = [
  ['basic', '기본 정보'],
  ['status', '시설·편의'],
  ['hours', '운영시간'],
  ['prices', '이용 요금'],
  ['menus', '먹거리'],
  ['json', 'JSON 입력'],
  ['history', '변경 이력'],
  ['manage', '숨김·삭제'],
] as const;
type Tab = (typeof TABS)[number][0];
/** 로그인 사용자에게 보이는 탭(JSON 일괄 입력·변경 이력은 관리자 전용) */
const USER_TABS: Tab[] = ['basic', 'status', 'hours', 'prices', 'menus'];

function useAdmin() {
  const user = useAuth((s) => s.user);
  return useQuery({ queryKey: ['isAdmin', user?.id], queryFn: () => api.isAdmin(), enabled: !!user });
}

/** 관리자 장소 목록: 검색해서 편집 화면으로 이동 */
export function AdminPlacesPage() {
  const admin = useAdmin();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 250);
  const list = useQuery({ queryKey: ['saunas', 'admin-places', q], queryFn: () => api.listSaunas({ query: q, order: 'recent', limit: 100, includeHidden: true }), enabled: !!admin.data });
  if (admin.isLoading) return <LoadingBlock />;
  if (!admin.data) return <EmptyState title="관리자 계정으로 로그인해 주세요." />;
  return (
    <div className="admin-place mx-auto max-w-4xl px-5 pb-12">
      <PageHeader title="장소 정보 관리" />
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="장소명·주소 검색" aria-label="장소 검색" data-testid="admin-place-search" />
      {list.isLoading ? (
        <LoadingBlock />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <ul className="admin-place-list" data-testid="admin-place-list">
          {(list.data ?? []).map((s) => (
            <li key={s.id}>
              <Link to={`/admin/places/${s.id}`}>
                <b>{s.name}{s.visibility === 'hidden' && <span className="admin-place-hidden" data-testid="admin-place-hidden">숨김</span>}</b>
                <span>{saunaRegion(s)}</span>
                <span className="admin-place-fill">{fillSummary(s)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function fillSummary(s: SaunaDirectoryRow) {
  const known = [...FEATURES, ...AMENITIES].filter(([k]) => s[k] && s[k] !== 'unknown').length;
  return `시설 확인 ${known}/11 · 대표 요금 ${s.rep_price_name ? '있음' : '없음'}`;
}

export function AdminPlacePage() {
  const admin = useAdmin();
  if (admin.isLoading) return <LoadingBlock />;
  if (!admin.data) return <EmptyState title="관리자 계정으로 로그인해 주세요." body="로그인한 사용자는 장소 상세페이지의 ‘정보 수정’에서 수정할 수 있습니다." />;
  return <PlaceInfoEditor admin />;
}

/** 로그인 사용자 장소 정보 수정(/explore/saunas/:saunaId/edit) */
export function PlaceEditPage() {
  const admin = useAdmin();
  if (admin.isLoading) return <LoadingBlock />;
  return <PlaceInfoEditor admin={Boolean(admin.data)} />;
}

function PlaceInfoEditor({ admin }: { admin: boolean }) {
  const { saunaId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const sauna = useQuery({ queryKey: ['sauna', saunaId], queryFn: () => api.getSauna(saunaId) });
  const info = useQuery({ queryKey: ['placeInfo', saunaId], queryFn: () => api.getPlaceInfo(saunaId) });
  const tabs = TABS.filter(([t]) => admin || USER_TABS.includes(t));
  const tab = (tabs.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'basic') as Tab;
  if (sauna.isLoading || info.isLoading) return <LoadingBlock />;
  if (sauna.error || info.error) return <ErrorState error={sauna.error ?? info.error} onRetry={() => (sauna.refetch(), info.refetch())} />;
  if (!sauna.data || !info.data) return <EmptyState title="장소를 찾을 수 없습니다." />;
  const s = sauna.data;
  return (
    <div className="admin-place mx-auto max-w-5xl px-4 pb-16 sm:px-5" data-testid="admin-place" data-mode={admin ? 'admin' : 'user'}>
      <PageHeader
        eyebrow={admin ? <Link to="/admin/places">장소 정보 관리</Link> : '장소 정보 수정'}
        title={s.name}
        actions={
          <Link to={`/explore/saunas/${s.id}`} className="text-[13px] text-pine underline">
            상세페이지
          </Link>
        }
      />
      {admin && s.visibility === 'hidden' && <Notice tone="warn" className="mb-3">숨긴 장소입니다. 목록·지도·검색·상세에서 보이지 않습니다. ‘숨김·삭제’ 탭에서 다시 공개할 수 있습니다.</Notice>}
      {admin ? (
        <p className="admin-place-id num">
          장소 ID {s.id} · {s.address ?? '주소 미등록'}
        </p>
      ) : (
        <div data-testid="user-edit-notice">
          <Notice title="저장하면 바로 반영됩니다">
            <p>직접 확인한 정보만 입력해 주세요. 모든 변경은 편집자와 함께 기록되며, 잘못된 내용은 관리자가 이전 상태로 되돌립니다.</p>
            <p className="mt-1 text-[12px]">이름·주소·지도 위치와 대표 그림은 여기서 바꿀 수 없습니다. 하루 30번까지 저장할 수 있습니다.</p>
          </Notice>
        </div>
      )}
      <div className="admin-place-tabs no-scrollbar" role="tablist" aria-label="장소 정보 입력">
        {tabs.map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setParams({ tab: t }, { replace: true })} data-testid={`admin-tab-${t}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="admin-place-panel">
        {tab === 'basic' && <BasicForm key={s.updated_at} s={s} admin={admin} />}
        {tab === 'status' && <StatusForm key={s.updated_at} s={s} />}
        {tab === 'hours' && <HoursForm key={s.updated_at + info.dataUpdatedAt} s={s} info={info.data} />}
        {tab === 'prices' && <PricesForm key={info.dataUpdatedAt} s={s} info={info.data} />}
        {tab === 'menus' && <MenusForm key={info.dataUpdatedAt} s={s} info={info.data} />}
        {tab === 'json' && admin && <JsonForm s={s} info={info.data} />}
        {tab === 'history' && admin && <HistoryPanel s={s} />}
        {tab === 'manage' && admin && <ManagePanel key={s.updated_at + s.visibility} s={s} />}
      </div>
    </div>
  );
}

const useInvalidatePlace = (saunaId: string) => {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['sauna', saunaId] }),
      qc.invalidateQueries({ queryKey: ['placeInfo', saunaId] }),
      qc.invalidateQueries({ queryKey: ['placeRevisions', saunaId] }),
      qc.invalidateQueries({ queryKey: ['saunas'] }),
      qc.invalidateQueries({ queryKey: ['discover'] }),
    ]);
};

// ── 숨김·삭제(관리자) ─────────────────────────────────────────────────────
const IMPACT_GONE: [keyof SaunaImpact, string][] = [
  ['reviews', '평점·한줄평'],
  ['shared_plans', '공동 도면'],
  ['shared_revisions', '공동 도면 변경 기록'],
  ['publications', '예전 공개 평면도'],
  ['info_revisions', '장소 정보 변경 기록'],
  ['suggestions', '정보 수정 제안'],
];
const IMPACT_KEPT: [keyof SaunaImpact, string][] = [
  ['users', '이 장소를 담은 사용자'],
  ['visits', '방문 기록'],
  ['wishlists', '한탕 계획'],
  ['floor_plans', '개인 평면도'],
];

function ManagePanel({ s }: { s: SaunaDirectoryRow }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const invalidate = useInvalidatePlace(s.id);
  const impact = useQuery({ queryKey: ['saunaImpact', s.id], queryFn: () => api.adminSaunaImpact(s.id) });
  const [busy, setBusy] = useState(false);
  const [hideOpen, setHideOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const hidden = s.visibility === 'hidden';

  const setVisibility = async (v: 'public' | 'hidden') => {
    setBusy(true);
    try {
      await api.adminSetSaunaVisibility(s.id, v);
      await invalidate();
      toast.show(v === 'hidden' ? '장소를 숨겼습니다. 언제든 다시 공개할 수 있습니다.' : '장소를 다시 공개했습니다.');
      setHideOpen(false);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.adminDeleteSauna(s.id, confirm);
      qc.removeQueries({ queryKey: ['sauna', s.id] });
      await qc.invalidateQueries({ queryKey: ['saunas'] });
      await qc.invalidateQueries({ queryKey: ['my'] });
      toast.show(`‘${s.name}’을(를) 완전히 삭제했습니다.`);
      navigate('/admin/places', { replace: true });
    } catch (e) {
      toast.error(e);
      setBusy(false);
    }
  };
  const count = (k: keyof SaunaImpact) => impact.data?.[k] ?? 0;

  return (
    <div className="space-y-8" data-testid="admin-manage">
      <section>
        <h2 className="text-[15px] font-semibold">{hidden ? '다시 공개' : '숨기기'}</h2>
        <p className="mt-1 mb-3 text-[13px] text-mute">
          {hidden
            ? '다시 공개하면 목록·지도·검색·상세에 바로 보입니다.'
            : '목록·지도·검색·상세에서 사라지고 데이터는 그대로 남습니다. 중복 등록·폐업처럼 되돌릴 가능성이 있으면 숨기기를 권합니다.'}
        </p>
        {hidden ? (
          <Button onClick={() => setVisibility('public')} loading={busy} data-testid="admin-unhide">다시 공개</Button>
        ) : (
          <Button onClick={() => setHideOpen(true)} data-testid="admin-hide"><EyeOff className="size-4" /> 장소 숨기기</Button>
        )}
      </section>

      <section className="rounded-md border border-danger/40 p-4">
        <h2 className="text-[15px] font-semibold text-danger">완전 삭제</h2>
        <p className="mt-1 text-[13px] text-mute">되돌릴 수 없습니다. 삭제 전 백업이 필요하면 SQL Editor에서 먼저 내보내 주세요.</p>
        {impact.isLoading ? <LoadingBlock /> : impact.error ? <ErrorState error={impact.error} onRetry={() => impact.refetch()} /> : (
          <div className="mt-3 grid gap-4 text-[13px] sm:grid-cols-2" data-testid="admin-impact">
            <div>
              <h3 className="mb-1 font-medium">함께 지워지는 것</h3>
              <ul className="space-y-0.5">{IMPACT_GONE.map(([k, l]) => <li key={k} className="flex justify-between"><span>{l}</span><span className="num">{count(k)}건</span></li>)}</ul>
            </div>
            <div>
              <h3 className="mb-1 font-medium">남는 것(장소 연결만 끊김)</h3>
              <ul className="space-y-0.5">{IMPACT_KEPT.map(([k, l]) => <li key={k} className="flex justify-between"><span>{l}</span><span className="num">{count(k)}{k === 'users' ? '명' : '건'}</span></li>)}</ul>
              <p className="mt-1 text-[12px] text-mute">사용자 기록에는 장소 이름이 그대로 남습니다.</p>
            </div>
          </div>
        )}
        <Button variant="danger" className="mt-4" onClick={() => setDeleteOpen(true)} disabled={!impact.data} data-testid="admin-delete">
          <Trash2 className="size-4" /> 완전 삭제
        </Button>
      </section>

      <ConfirmDialog
        open={hideOpen}
        onClose={() => setHideOpen(false)}
        title={`‘${s.name}’을(를) 숨길까요?`}
        body="목록·지도·검색·상세에서 사라집니다. 이 장소를 담은 사용자 기록에는 장소 이름이 남습니다. 언제든 다시 공개할 수 있습니다."
        confirmLabel="숨기기"
        loading={busy}
        onConfirm={() => setVisibility('hidden')}
      />
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => (setDeleteOpen(false), setConfirm(''))}
        title={`‘${s.name}’을(를) 완전히 삭제할까요?`}
        body={
          <div className="space-y-3">
            <p>평점·한줄평 {count('reviews')}건, 공동 도면 {count('shared_plans')}건 등 이 장소의 공개 자료가 함께 지워지며 되돌릴 수 없습니다.</p>
            <Field label="확인을 위해 장소 이름을 그대로 입력하세요" htmlFor="del-sauna-name" hint={s.name}>
              <Input id="del-sauna-name" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" data-testid="admin-delete-confirm" />
            </Field>
          </div>
        }
        confirmLabel="영구 삭제"
        danger
        loading={busy}
        onConfirm={() => confirm.trim() === s.name.trim() && remove()}
      />
    </div>
  );
}

// ── 변경 이력(관리자) ─────────────────────────────────────────────────────
function HistoryPanel({ s }: { s: SaunaDirectoryRow }) {
  const list = useQuery({ queryKey: ['placeRevisions', s.id], queryFn: () => api.listPlaceRevisions(s.id) });
  const invalidate = useInvalidatePlace(s.id);
  const [target, setTarget] = useState<{ rev: PlaceRevision; later: number } | null>(null);
  const [busy, setBusy] = useState(false);
  if (list.isLoading) return <LoadingBlock />;
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const revs = list.data ?? [];
  const revert = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api.revertPlaceRevision(target.rev.id);
      await invalidate();
      toast.show('변경 직전 상태로 되돌렸습니다. 되돌린 내용도 이력에 남았습니다.');
      setTarget(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  if (!revs.length) return <EmptyState title="아직 변경 기록이 없습니다." body="이 기능을 적용한 뒤 저장된 변경부터 기록됩니다." />;
  return (
    <div className="admin-history" data-testid="history-list">
      <p className="admin-help">최신순입니다. ‘이 변경 전으로 되돌리기’는 그 변경 직전 상태로 복원하므로, 그 뒤에 저장된 변경도 함께 되돌아갑니다. 되돌린 내용도 새 기록으로 남아 다시 되돌릴 수 있습니다.</p>
      <ol>
        {revs.map((r, i) => (
          <RevisionItem key={r.id} r={r} index={i} onRevert={() => setTarget({ rev: r, later: i })} />
        ))}
      </ol>
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        title="이 변경 전으로 되돌릴까요?"
        body={target ? `${new Date(target.rev.created_at).toLocaleString('ko-KR')} ${editorText(target.rev)}의 변경 직전 상태로 복원합니다.${target.later > 0 ? ` 그 뒤에 저장된 변경 ${target.later}건도 함께 되돌아갑니다.` : ''}` : ''}
        confirmLabel="되돌리기"
        danger
        loading={busy}
        onConfirm={revert}
      />
    </div>
  );
}

const editorText = (r: PlaceRevision) => (r.editor_id ? `${r.editor_name ?? '이름 없음'}${r.editor_username ? ` (@${r.editor_username})` : ''}` : '탈퇴한 사용자');

function RevisionItem({ r, index, onRevert }: { r: PlaceRevision; index: number; onRevert: () => void }) {
  const [open, setOpen] = useState(index === 0);
  const rows: DiffRow[] = useMemo(() => revisionDiff(r.before, r.after), [r]);
  return (
    <li className={cn('admin-rev', r.reverted_at && 'is-reverted')} data-testid="history-item" data-kind={r.kind}>
      <div className="admin-rev-head">
        <span className="num">{new Date(r.created_at).toLocaleString('ko-KR')}</span>
        <b>{editorText(r)}</b>
        {r.editor_is_admin && <span className="explorer-badge">관리자</span>}
        {r.kind === 'revert' && <span className="explorer-badge is-visited">되돌리기</span>}
        {r.reverted_at && <span className="explorer-badge">되돌려짐</span>}
        <span className="text-mute">{r.sections.map((k) => REVISION_SECTION_LABEL[k]).join(' · ') || '변경 없음'}</span>
      </div>
      <div className="admin-rev-actions">
        <Button size="sm" variant="ghost" onClick={() => setOpen((x) => !x)}>
          {open ? '변경 내용 접기' : `변경 내용 ${rows.length}건 보기`}
        </Button>
        <Button size="sm" onClick={onRevert} data-testid="history-revert">
          이 변경 전으로 되돌리기
        </Button>
      </div>
      {open && (
        <div className="admin-diff">
          {rows.length === 0 ? (
            <p className="admin-help">표시할 차이가 없습니다.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>구역</th>
                  <th>항목</th>
                  <th>변경 전</th>
                  <th>변경 후</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x, i) => (
                  <tr key={i} className={`is-${x.kind}`}>
                    <td>{x.section}</td>
                    <td>{x.label}</td>
                    <td>{x.before}</td>
                    <td>{x.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </li>
  );
}

/** 공통 저장: 값 검사 → 서버 저장 → 공개 화면 캐시 갱신 */
function useSave(saunaId: string) {
  const invalidate = useInvalidatePlace(saunaId);
  const [busy, setBusy] = useState(false);
  const save = async (payload: PlaceInfoPayload, done = '저장했습니다.') => {
    const errors = validatePayload(payload);
    if (errors.length) {
      toast.error(new Error(errors[0]));
      return null;
    }
    setBusy(true);
    try {
      const r = await api.savePlaceInfo(saunaId, payload);
      await invalidate();
      toast.show(r.revision_id === null ? '바뀐 내용이 없습니다.' : done);
      return r;
    } catch (e) {
      toast.error(e);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { save, busy };
}

const nn = (v: string) => (v.trim() ? v.trim() : null);

// ── 기본 정보 ─────────────────────────────────────────────────────────────
function BasicForm({ s, admin }: { s: SaunaDirectoryRow; admin: boolean }) {
  const { save, busy } = useSave(s.id);
  const [f, setF] = useState({
    name: s.name,
    phone: s.phone ?? '',
    website: s.website ?? '',
    instagram_url: s.instagram_url ?? '',
    reservation_policy: s.reservation_policy ?? 'unknown',
    operating_status: s.operating_status,
    information_notes: s.information_notes ?? '',
    information_source: s.information_source ?? '',
    last_verified_at: s.last_verified_at ?? '',
  });
  const [relocate, setRelocate] = useState(false);
  const [loc, setLoc] = useState<LocationDraft>(emptyDraft(s.address ?? ''));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const draft = useIsDraft();
  useDraftCollector('basic', () => ({
    basic: compact({
      phone: nn(f.phone),
      website: nn(f.website),
      instagram_url: nn(f.instagram_url),
      reservation_policy: f.reservation_policy,
      operating_status: f.operating_status,
      information_notes: nn(f.information_notes),
      information_source: nn(f.information_source),
      last_verified_at: nn(f.last_verified_at),
    }) as PlaceInfoPayload['basic'],
  }));
  const submit = () => {
    if (draft) return;
    const basic: PlaceInfoPayload['basic'] = {
      ...(admin ? { name: f.name.trim() } : {}),
      phone: nn(f.phone),
      website: nn(f.website),
      instagram_url: nn(f.instagram_url),
      reservation_policy: f.reservation_policy,
      operating_status: f.operating_status,
      information_notes: nn(f.information_notes),
      information_source: nn(f.information_source),
      last_verified_at: nn(f.last_verified_at),
    };
    if (relocate) {
      if (!loc.point && !loc.address.trim()) return toast.error(new Error('주소를 검색해 고르거나 입력해 주세요.'));
      Object.assign(basic, {
        address: nn(loc.address),
        parcel_address: nn(loc.parcelAddress),
        detail_address: nn(loc.detailAddress),
        region: regionFromAddress(loc.address || loc.parcelAddress),
        ...(loc.point ? { latitude: loc.point.lat, longitude: loc.point.lng, location_source: loc.source === 'address_api' ? 'address_api' : 'map_pick' } : {}),
      });
    }
    void save({ basic }, '기본 정보를 저장했습니다.');
  };
  return (
    <form className="admin-form" onSubmit={(e) => (e.preventDefault(), submit())}>
      {draft ? null : !admin ? (
        <Field label="장소명 · 주소" hint="이름·주소·지도 위치는 관리자(또는 처음 등록한 사람)만 바꿀 수 있습니다. 틀렸다면 상세페이지에서 신고해 주세요.">
          <p className="admin-readonly">
            {s.name} · {[s.address, s.detail_address].filter(Boolean).join(' ') || '주소 미등록'}
          </p>
        </Field>
      ) : (
        <>
      <Field label="장소명" htmlFor="ap-name">
        <Input id="ap-name" value={f.name} onChange={set('name')} maxLength={80} required />
      </Field>
      <Field label="주소" hint={s.latitude != null ? '지도 위치가 확인된 장소입니다. 주소를 바꾸면 지도 위치도 함께 다시 정합니다.' : '지도 위치가 확인되지 않았습니다.'}>
        <p className="admin-readonly">{[s.address, s.detail_address].filter(Boolean).join(' ') || '주소 미등록'}</p>
        {relocate ? (
          <div className="mt-2 space-y-2">
            <AddressLocator value={loc} onChange={setLoc} idPrefix="admin-place" initialQuery={s.address ?? s.name} />
            <Button size="sm" variant="ghost" onClick={() => setRelocate(false)}>
              주소 변경 취소
            </Button>
          </div>
        ) : (
          <Button size="sm" onClick={() => setRelocate(true)} className="mt-2">
            주소·지도 위치 변경
          </Button>
        )}
      </Field>
        </>
      )}
      <div className="admin-grid">
        <Field label="연락처" htmlFor="ap-phone" optional>
          <Input id="ap-phone" value={f.phone} onChange={set('phone')} inputMode="tel" maxLength={40} placeholder="02-000-0000" />
        </Field>
        <Field label="예약 필요 여부" htmlFor="ap-resv">
          <Select id="ap-resv" value={f.reservation_policy} onChange={set('reservation_policy')}>
            {Object.entries(RESERVATION_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="홈페이지" htmlFor="ap-web" optional>
          <Input id="ap-web" value={f.website} onChange={set('website')} type="url" placeholder="https://" maxLength={300} />
        </Field>
        <Field label="인스타그램" htmlFor="ap-insta" optional>
          <Input id="ap-insta" value={f.instagram_url} onChange={set('instagram_url')} type="url" placeholder="https://instagram.com/…" maxLength={300} />
        </Field>
        <Field label="운영 상태" htmlFor="ap-op">
          <Select id="ap-op" value={f.operating_status} onChange={set('operating_status')}>
            {(['operating', 'temporarily_closed', 'closed', 'unknown', ...(['relocated', 'renamed'].includes(s.operating_status) ? [s.operating_status] : [])] as Sauna['operating_status'][]).map((k) => (
              <option key={k} value={k}>
                {k === 'operating' ? '영업' : OPERATING_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="정보 확인일" htmlFor="ap-verified" optional>
          <div className="flex gap-2">
            <Input id="ap-verified" type="date" value={f.last_verified_at} onChange={set('last_verified_at')} max={todayLocal()} />
            <Button size="sm" onClick={() => setF((x) => ({ ...x, last_verified_at: todayLocal() }))}>
              오늘
            </Button>
          </div>
        </Field>
      </div>
      <Field label="이용 안내" htmlFor="ap-notes" optional hint="임시휴업 안내, 이용 규칙 등 자유 텍스트">
        <Textarea id="ap-notes" value={f.information_notes} onChange={set('information_notes')} maxLength={2000} />
      </Field>
      <Field label="정보 출처" htmlFor="ap-source" optional>
        <Input id="ap-source" value={f.information_source} onChange={set('information_source')} maxLength={300} placeholder="예: 현장 방문, 전화 확인, 공식 홈페이지" />
      </Field>
      {!draft && (s.opening_hours || s.admission_fee) && (
        <Notice title="등록 당시 입력된 텍스트(보존)">
          {s.opening_hours && <p>영업시간: {s.opening_hours}</p>}
          {s.admission_fee && <p>이용요금: {s.admission_fee}</p>}
          <p className="mt-1 text-[12px]">구조화된 운영시간·요금이 등록되면 상세페이지에서는 구조화 정보가 우선 표시됩니다.</p>
        </Notice>
      )}
      <SaveBar busy={busy} />
    </form>
  );
}

// ── 등록 화면용 초안 모드 ─────────────────────────────────────────────────
// 장소 등록 화면에서 이 파일의 입력 폼을 그대로 씁니다. 초안 모드에서는 탭마다 저장하지 않고,
// 각 폼이 지금 입력값을 저장 형식(PlaceInfoPayload)으로 돌려주는 함수를 등록해 두었다가 등록 버튼에서 한 번에 모읍니다.
type Collector = () => PlaceInfoPayload | null; // null = 입력 오류(이미 안내함)
const DraftCtx = createContext<Map<string, Collector> | null>(null);
const useIsDraft = () => useContext(DraftCtx) !== null;
function useDraftCollector(key: string, collect: Collector) {
  const map = useContext(DraftCtx);
  const ref = useRef(collect);
  ref.current = collect;
  useEffect(() => {
    if (!map) return;
    map.set(key, () => ref.current());
    return () => void map.delete(key);
  }, [map, key]);
}
const DRAFT_ORDER = ['basic', 'status', 'hours', 'prices', 'menus'];
/** 초안 모드에서 값이 없는 항목(빈 문자열·미확인·빈 목록)은 보내지 않습니다. */
const compact = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== 'unknown' && !(Array.isArray(v) && !v.length))) as Partial<T>;

export interface PlaceInfoDraftHandle {
  /** 입력값을 하나의 저장 형식으로 모읍니다. 입력 오류가 있으면 안내하고 null, 입력이 없으면 빈 객체 */
  collect(): PlaceInfoPayload | null;
}

/** 장소 등록 화면의 장소 정보 입력(장소 정보 관리와 같은 폼, 모두 선택 입력) */
export function PlaceInfoDraft({ category, handle }: { category: Category; handle: MutableRefObject<PlaceInfoDraftHandle | null> }) {
  const [map] = useState(() => new Map<string, Collector>());
  const [tab, setTab] = useState<Tab>('basic');
  const s = useMemo(
    () => ({ ...UNKNOWN_INFO, id: 'draft', name: '', category, operating_status: 'unknown', closure_rules: [], hours_notes: null }) as unknown as SaunaDirectoryRow,
    [category],
  );
  const info = useMemo<PlaceInfo>(() => ({ hours: [], prices: [], menus: [] }), []);
  handle.current = {
    collect() {
      const out: PlaceInfoPayload = {};
      for (const key of DRAFT_ORDER) {
        const fn = map.get(key);
        if (!fn) continue;
        const part = fn();
        if (part === null) {
          setTab(key as Tab);
          return null;
        }
        for (const [k, v] of Object.entries(part) as [keyof PlaceInfoPayload, unknown][]) {
          if (k === 'basic') out.basic = { ...out.basic, ...(v as PlaceInfoPayload['basic']) };
          else (out as Record<string, unknown>)[k] = v;
        }
      }
      if (out.basic && !Object.keys(out.basic).length) delete out.basic;
      const errors = validatePayload(out);
      if (errors.length) {
        toast.error(new Error(errors[0]));
        return null;
      }
      return out;
    },
  };
  return (
    <DraftCtx.Provider value={map}>
      <div className="admin-place" data-testid="place-info-draft">
        <div className="admin-place-tabs no-scrollbar" role="tablist" aria-label="장소 정보 입력">
          {TABS.filter(([t]) => USER_TABS.includes(t)).map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`draft-tab-${t}`}>
              {label}
            </button>
          ))}
        </div>
        {/* 탭을 옮겨도 입력값이 남도록 모든 폼을 그려 두고 고른 탭만 보입니다. */}
        <div className="admin-place-panel">
          <div hidden={tab !== 'basic'}>
            <BasicForm s={s} admin={false} />
          </div>
          <div hidden={tab !== 'status'}>
            <StatusForm s={s} />
          </div>
          <div hidden={tab !== 'hours'}>
            <HoursForm s={s} info={info} />
          </div>
          <div hidden={tab !== 'prices'}>
            <PricesForm s={s} info={info} />
          </div>
          <div hidden={tab !== 'menus'}>
            <MenusForm s={s} info={info} />
          </div>
        </div>
      </div>
    </DraftCtx.Provider>
  );
}

function SaveBar({ busy, label = '저장', disabled, extra }: { busy: boolean; label?: string; disabled?: boolean; extra?: React.ReactNode }) {
  if (useIsDraft()) return null; // 등록 화면에서는 등록 버튼이 한 번에 저장합니다.
  return (
    <div className="admin-save">
      {extra}
      <Button type="submit" variant="primary" loading={busy} disabled={disabled} data-testid="admin-save">
        {label}
      </Button>
    </div>
  );
}

// ── 시설·편의 ─────────────────────────────────────────────────────────────
function TriPicker({ k, label, value, onChange }: { k: StatusKey; label: string; value: Tri; onChange: (v: Tri) => void }) {
  return (
    <div className="admin-tri" data-testid={`tri-${k}`}>
      <span>{label}</span>
      <Segmented<Tri> ariaLabel={label} value={value} onChange={onChange} options={(['yes', 'no', 'unknown'] as Tri[]).map((v) => ({ value: v, label: TRI_LABEL[v] }))} />
    </div>
  );
}

function StatusForm({ s }: { s: SaunaDirectoryRow }) {
  const { save, busy } = useSave(s.id);
  const [v, setV] = useState<Record<StatusKey, Tri>>(() => Object.fromEntries([...FEATURES, ...AMENITIES].map(([k]) => [k, s[k] ?? 'unknown'])) as Record<StatusKey, Tri>);
  const draft = useIsDraft();
  const info = useQuery({ queryKey: ['placeInfo', s.id], queryFn: () => api.getPlaceInfo(s.id), enabled: !draft });
  const warnings = consistencyWarnings(v, info.data?.menus ?? [], info.data?.prices ?? []).filter((w) => !w.startsWith('대표 요금'));
  useDraftCollector('status', () => {
    const known = compact(v) as Partial<Record<StatusKey, Tri>>;
    return Object.keys(known).length ? { status: known } : {};
  });
  return (
    <form className="admin-form" onSubmit={(e) => (e.preventDefault(), !draft && void save({ status: v }, '시설·편의 정보를 저장했습니다.'))}>
      <p className="admin-help">확인된 항목만 바꾸면 됩니다. 미확인 항목은 그대로 두어도 저장됩니다. 대표 유형이나 장소명으로 짐작해 입력하지 마세요.</p>
      <h3>핵심 시설 속성</h3>
      <div className="admin-tris">
        {FEATURES.map(([k, label]) => (
          <TriPicker key={k} k={k} label={label} value={v[k]} onChange={(x) => setV((o) => ({ ...o, [k]: x }))} />
        ))}
      </div>
      <h3>편의시설</h3>
      <div className="admin-tris">
        {AMENITIES.map(([k, label]) => (
          <TriPicker key={k} k={k} label={label} value={v[k]} onChange={(x) => setV((o) => ({ ...o, [k]: x }))} />
        ))}
      </div>
      {warnings.length > 0 && (
        <Notice tone="warn" title="확인이 필요합니다">
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </Notice>
      )}
      <SaveBar busy={busy} />
    </form>
  );
}

// ── 운영시간 ──────────────────────────────────────────────────────────────
const MODES: [HoursModel['mode'], string][] = [
  ['daily', '매일 동일'],
  ['weekday_weekend', '평일 / 주말 구분'],
  ['weekly', '요일별 설정'],
  ['24h', '24시간 운영'],
  ['unknown', '미확인'],
];

function TimePair({ open, close, onChange, idp }: { open: string; close: string; onChange: (o: string, c: string) => void; idp: string }) {
  return (
    <div className="admin-time">
      <label>
        <span>개점</span>
        <Input type="time" value={open} onChange={(e) => onChange(e.target.value, close)} aria-label="개점 시간" data-testid={`${idp}-open`} />
      </label>
      <label>
        <span>종료</span>
        <Input type="time" value={close} onChange={(e) => onChange(open, e.target.value)} aria-label="종료 시간" data-testid={`${idp}-close`} />
      </label>
      {open && close && close <= open && <small className="admin-next-day">익일 {close} 종료</small>}
    </div>
  );
}

function HoursForm({ s, info }: { s: SaunaDirectoryRow; info: PlaceInfo }) {
  const { save, busy } = useSave(s.id);
  const [scope, setScope] = useState<HoursScope>('main');
  const [models, setModels] = useState<Record<HoursScope, HoursModel>>(() => Object.fromEntries((['main', 'jjimjil', 'restaurant', 'snack_bar'] as HoursScope[]).map((sc) => [sc, rowsToHoursModel(info.hours, sc)])) as Record<HoursScope, HoursModel>);
  const [rules, setRules] = useState<string[]>(s.closure_rules ?? []);
  const [notes, setNotes] = useState(s.hours_notes ?? '');
  const [rule, setRule] = useState({ nth: '2', day: 'tue' as Day });
  const [copyFrom, setCopyFrom] = useState<Day>('mon');
  const [copyTo, setCopyTo] = useState<Day[]>([]);
  const m = models[scope];
  const up = (patch: Partial<HoursModel>) => setModels((x) => ({ ...x, [scope]: { ...x[scope], ...patch } }));
  const upDay = (d: Day, patch: Partial<HoursModel['days'][Day]>) => up({ days: { ...m.days, [d]: { ...m.days[d], ...patch } } });
  const { rows, errors } = useMemo(() => hoursModelToRows(m, scope), [m, scope]);
  const draft = useIsDraft();
  useDraftCollector('hours', () => {
    const scopes: HoursScope[] = [];
    const all: typeof rows = [];
    for (const sc of ['main', 'jjimjil', 'restaurant', 'snack_bar'] as HoursScope[]) {
      if (models[sc].mode === 'unknown') continue;
      const r = hoursModelToRows(models[sc], sc);
      if (r.errors.length) {
        setScope(sc);
        toast.error(new Error(`${SCOPE_LABEL[sc]}: ${r.errors[0]}`));
        return null;
      }
      scopes.push(sc);
      all.push(...r.rows);
    }
    const basic = compact({ closure_rules: rules, hours_notes: nn(notes) });
    return { ...(scopes.length ? { hours: { scopes, rows: all } } : {}), ...(Object.keys(basic).length ? { basic } : {}) } as PlaceInfoPayload;
  });
  const submit = () => {
    if (draft) return;
    if (errors.length) return toast.error(new Error(errors[0]));
    void save({ hours: { scopes: [scope], rows }, ...(scope === 'main' ? { basic: { closure_rules: rules, hours_notes: nn(notes) } } : {}) }, `${SCOPE_LABEL[scope]}을 저장했습니다.`);
  };
  const weekly = m.mode === 'daily' || m.mode === 'weekday_weekend';
  return (
    <form className="admin-form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <Field label="입력할 시간" hint="기본 운영시간 외의 시설별 시간은 확인된 경우에만 입력합니다.">
        <Segmented<HoursScope> ariaLabel="시간 범위" value={scope} onChange={setScope} options={(['main', 'jjimjil', 'restaurant', 'snack_bar'] as HoursScope[]).map((sc) => ({ value: sc, label: SCOPE_LABEL[sc] }))} className="flex-wrap" />
      </Field>
      <fieldset className="admin-modes">
        <legend>운영 방식</legend>
        {MODES.map(([k, label]) => (
          <label key={k}>
            <input type="radio" name="hours-mode" value={k} checked={m.mode === k} onChange={() => up({ mode: k })} data-testid={`mode-${k}`} /> {label}
          </label>
        ))}
      </fieldset>
      {weekly && (
        <>
          <Field label={m.mode === 'daily' ? '매일' : '평일(월–금)'}>
            <TimePair idp="h-main" open={m.open} close={m.close} onChange={(open, close) => up({ open, close })} />
          </Field>
          {m.mode === 'weekday_weekend' && (
            <Field label="주말(토–일)">
              <TimePair idp="h-weekend" open={m.weekend.open} close={m.weekend.close} onChange={(open, close) => up({ weekend: { ...m.weekend, open, close } })} />
            </Field>
          )}
          <div className="admin-grid">
            <Field label="마지막 입장" htmlFor="h-last" optional>
              <Input id="h-last" type="time" value={m.lastAdmission ?? ''} onChange={(e) => up({ lastAdmission: e.target.value || null })} />
            </Field>
            {m.mode === 'weekday_weekend' && (
              <Field label="주말 마지막 입장" htmlFor="h-wlast" optional>
                <Input id="h-wlast" type="time" value={m.weekend.lastAdmission ?? ''} onChange={(e) => up({ weekend: { ...m.weekend, lastAdmission: e.target.value || null } })} />
              </Field>
            )}
          </div>
          <Field label="매주 정기휴무" optional>
            <div className="admin-days" role="group" aria-label="정기휴무 요일">
              {DAYS.map((d) => (
                <button key={d} type="button" aria-pressed={m.closedWeekdays.includes(d)} onClick={() => up({ closedWeekdays: m.closedWeekdays.includes(d) ? m.closedWeekdays.filter((x) => x !== d) : [...m.closedWeekdays, d] })} data-testid={`closed-${d}`}>
                  {DAY_LABEL[d]}
                </button>
              ))}
            </div>
          </Field>
        </>
      )}
      {m.mode === 'weekly' && (
        <div className="admin-week">
          {DAYS.map((d) => {
            const day = m.days[d];
            return (
              <div key={d} className="admin-week-row">
                <strong>{DAY_LABEL[d]}</strong>
                <Select value={day.status} onChange={(e) => upDay(d, { status: e.target.value as never })} aria-label={`${DAY_LABEL[d]}요일 운영 상태`} className="h-10">
                  <option value="open">일반 운영</option>
                  <option value="24h">24시간</option>
                  <option value="closed">정기휴무</option>
                  <option value="unknown">미확인</option>
                </Select>
                {day.status === 'open' && (
                  <div className="admin-week-times">
                    {day.intervals.map((iv, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <TimePair idp={`h-${d}-${i}`} open={iv.open} close={iv.close} onChange={(open, close) => upDay(d, { intervals: day.intervals.map((x, k) => (k === i ? { open, close } : x)) })} />
                        {day.intervals.length > 1 && (
                          <button type="button" aria-label="구간 삭제" onClick={() => upDay(d, { intervals: day.intervals.filter((_, k) => k !== i) })}>
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-2">
                      {day.intervals.length < 4 && (
                        <button type="button" className="admin-link" onClick={() => upDay(d, { intervals: [...day.intervals, { open: '', close: '' }] })}>
                          + 운영 구간 추가
                        </button>
                      )}
                      <label className="admin-inline">
                        마지막 입장 <Input type="time" value={day.lastAdmission ?? ''} onChange={(e) => upDay(d, { lastAdmission: e.target.value || null })} className="h-9 w-28" />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div className="admin-copy">
            <Copy className="size-4" />
            <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value as Day)} aria-label="복사할 요일" className="h-9 w-auto">
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {DAY_LABEL[d]}요일
                </option>
              ))}
            </Select>
            <span>시간을</span>
            <div className="admin-days" role="group" aria-label="붙여 넣을 요일">
              {DAYS.filter((d) => d !== copyFrom).map((d) => (
                <button key={d} type="button" aria-pressed={copyTo.includes(d)} onClick={() => setCopyTo((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>
                  {DAY_LABEL[d]}
                </button>
              ))}
            </div>
            <Button size="sm" disabled={!copyTo.length} onClick={() => (up({ days: { ...m.days, ...Object.fromEntries(copyTo.map((d) => [d, structuredClone(m.days[copyFrom])])) } }), setCopyTo([]))}>
              선택한 요일에 복사
            </Button>
          </div>
        </div>
      )}
      {m.mode === 'weekly' && DAYS.every((d) => m.days[d].status === 'unknown') && (
        <Button size="sm" onClick={() => up({ days: Object.fromEntries(DAYS.map((d) => [d, { ...emptyDay(), status: 'open' }])) as HoursModel['days'] })}>
          모든 요일을 일반 운영으로 시작
        </Button>
      )}
      {scope === 'main' && (
        <>
          <Field label="월 단위 반복 휴무" optional hint="예: 매월 둘째 주 화요일. 더 복잡한 휴무는 아래 추가 운영 안내에 적어 주세요.">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={rule.nth} onChange={(e) => setRule((r) => ({ ...r, nth: e.target.value }))} aria-label="주차" className="h-9 w-auto">
                {['1', '2', '3', '4', '5', 'L'].map((n) => (
                  <option key={n} value={n}>
                    {n === 'L' ? '마지막' : `${n}째`} 주
                  </option>
                ))}
              </Select>
              <Select value={rule.day} onChange={(e) => setRule((r) => ({ ...r, day: e.target.value as Day }))} aria-label="요일" className="h-9 w-auto">
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {DAY_LABEL[d]}요일
                  </option>
                ))}
              </Select>
              <Button size="sm" onClick={() => setRules((x) => [...new Set([...x, `${rule.nth}-${rule.day}`])])}>
                추가
              </Button>
              {rules.map((r) => (
                <button key={r} type="button" className="admin-pill" onClick={() => setRules((x) => x.filter((y) => y !== r))} aria-label={`${r} 휴무 삭제`}>
                  {r.replace('L', '마지막').replace(/^(\d)/, '$1째')} ×
                </button>
              ))}
            </div>
          </Field>
          <Field label="추가 운영 안내" htmlFor="h-notes" optional hint="찜질시설 시간 차이, 정기 청소 시간, 특별 운영 안내 등">
            <Textarea id="h-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </Field>
        </>
      )}
      {errors.length > 0 && m.mode !== 'unknown' && (
        <Notice tone="warn">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </Notice>
      )}
      <SaveBar busy={busy} label={`${SCOPE_LABEL[scope]} 저장`} />
    </form>
  );
}

// ── 금액 입력: "12000", "12000-15000", 빈칸(미확인), "0"(무료) ───────────────
const moneyText = (r: { amount: number | null; min_amount: number | null; max_amount: number | null }) =>
  r.amount != null ? String(r.amount) : r.min_amount != null || r.max_amount != null ? `${r.min_amount ?? ''}-${r.max_amount ?? ''}` : '';
function parseMoney(v: string): { amount: number | null; min_amount: number | null; max_amount: number | null } | null {
  const t = v.replace(/[,\s원]/g, '');
  if (!t) return { amount: null, min_amount: null, max_amount: null };
  if (/^\d+$/.test(t)) return { amount: Number(t), min_amount: null, max_amount: null };
  const m = /^(\d*)[-~](\d*)$/.exec(t);
  if (m && (m[1] || m[2])) return { amount: null, min_amount: m[1] ? Number(m[1]) : null, max_amount: m[2] ? Number(m[2]) : null };
  return null;
}
function MoneyInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const bad = parseMoney(value) === null;
  return <Input value={value} onChange={(e) => onChange(e.target.value)} inputMode="numeric" placeholder="미확인" aria-label={label} aria-invalid={bad} className={cn('h-10 num', bad && 'border-danger')} />;
}

type PriceDraft = PriceRow & { money: string };
const toPriceDraft = (p: PriceRow): PriceDraft => ({ ...p, money: moneyText(p) });

function PricesForm({ s, info }: { s: SaunaDirectoryRow; info: PlaceInfo }) {
  const { save, busy } = useSave(s.id);
  const [rows, setRows] = useState<PriceDraft[]>(() => info.prices.map(toPriceDraft));
  const [bulkDate, setBulkDate] = useState('');
  const [confirm, setConfirm] = useState(false);
  const up = (i: number, patch: Partial<PriceDraft>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const add = (preset?: (typeof PRICE_PRESETS)[number]) =>
    setRows((r) => [...r, { name: preset?.name ?? '', amount: null, min_amount: null, max_amount: null, unit: preset?.unit ?? 'person', condition: preset?.condition ?? null, usage_time: null, is_representative: !r.some((x) => x.is_representative) && (preset?.unit ?? 'person') === 'person', notes: null, verified_at: bulkDate || null, money: '' }]);
  const items = (): PriceRow[] | null => {
    const out: PriceRow[] = [];
    for (const [i, r] of rows.entries()) {
      const money = parseMoney(r.money);
      if (!money) {
        toast.error(new Error(`요금 ${i + 1}: 금액은 숫자(예: 12000) 또는 범위(예: 12000-15000)로 입력합니다.`));
        return null;
      }
      const { money: _m, ...rest } = r;
      void _m;
      out.push({ ...rest, ...money, name: r.name.trim(), condition: r.condition?.trim() || null, usage_time: r.usage_time?.trim() || null, notes: r.notes?.trim() || null, sort_order: i + 1 });
    }
    return out;
  };
  const removed = info.prices.filter((p) => !rows.some((r) => r.id === p.id));
  const draft = useIsDraft();
  useDraftCollector('prices', () => {
    if (!rows.length) return {};
    const list = items();
    return list ? { prices: { mode: 'replace', items: list } } : null;
  });
  const doSave = () => {
    if (draft) return;
    const list = items();
    if (list) void save({ prices: { mode: 'replace', items: list } }, '이용 요금을 저장했습니다.');
  };
  const warn = consistencyWarnings(s, [], rows.map((r) => ({ ...r, ...(parseMoney(r.money) ?? {}) })));
  return (
    <form className="admin-form" onSubmit={(e) => (e.preventDefault(), removed.length ? setConfirm(true) : doSave())}>
      <p className="admin-help">금액은 원 단위 숫자로 입력합니다. 범위는 12000-15000, 무료는 0, 모르면 비워 두세요(가격 미확인). 대표 요금은 목록·가격대 검색에 쓰이며, 1인 단위일 때만 가격대 검색과 가격순 정렬에 포함됩니다.</p>
      <div className="admin-presets" aria-label="자주 쓰는 요금 항목">
        {PRICE_PRESETS.map((p) => (
          <button key={p.name} type="button" onClick={() => add(p)}>
            + {p.name}
          </button>
        ))}
      </div>
      <div className="admin-table" role="table" aria-label="이용 요금" data-testid="price-rows">
        <div className="admin-tr admin-th" role="row">
          <span>대표</span>
          <span>요금명</span>
          <span>금액(원)</span>
          <span>단위</span>
          <span>조건 · 이용 시간</span>
          <span>확인일</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={r.id ?? `n${i}`} className="admin-tr" role="row" data-testid="price-row">
            <label className="admin-rep">
              <input type="radio" name="rep" checked={r.is_representative} onChange={() => setRows((x) => x.map((y, k) => ({ ...y, is_representative: k === i })))} aria-label="대표 요금" />
              <span className="sm:hidden">대표</span>
            </label>
            <Input value={r.name} onChange={(e) => up(i, { name: e.target.value })} placeholder="요금명" aria-label="요금명" maxLength={40} className="h-10" list="price-presets" />
            <MoneyInput value={r.money} onChange={(v) => up(i, { money: v })} label="금액" />
            <Select value={r.unit} onChange={(e) => up(i, { unit: e.target.value as PriceRow['unit'] })} aria-label="이용 단위" className="h-10">
              {Object.entries(PRICE_UNIT_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <div className="admin-pair">
              <Input value={r.condition ?? ''} onChange={(e) => up(i, { condition: e.target.value })} placeholder="조건(평일·성인 등)" aria-label="이용 조건" maxLength={60} className="h-10" />
              <Input value={r.usage_time ?? ''} onChange={(e) => up(i, { usage_time: e.target.value })} placeholder="이용 시간(2시간 등)" aria-label="이용 시간" maxLength={40} className="h-10" />
            </div>
            <Input type="date" value={r.verified_at ?? ''} onChange={(e) => up(i, { verified_at: e.target.value || null })} aria-label="정보 확인일" className="h-10" />
            <button type="button" aria-label={`${r.name || '요금'} 삭제`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))} className="admin-del">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
      </div>
      <datalist id="price-presets">
        {PRICE_PRESETS.map((p) => (
          <option key={p.name} value={p.name} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => add()} data-testid="add-price">
          <Plus className="size-4" /> 요금 항목 추가
        </Button>
        <span className="ml-auto flex items-center gap-2 text-[13px]">
          확인일 일괄
          <Input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} className="h-9 w-40" aria-label="확인일 일괄 적용 날짜" />
          <Button size="sm" disabled={!bulkDate} onClick={() => setRows((x) => x.map((y) => ({ ...y, verified_at: bulkDate })))}>
            모두 적용
          </Button>
        </span>
      </div>
      {rows.length > 0 && (
        <p className="admin-preview">
          대표 가격 미리보기: {(() => {
            const rep = rows.find((r) => r.is_representative);
            const m = rep && parseMoney(rep.money);
            return rep && m ? `${rep.name || '이름 없음'} ${amountText(m) ?? '가격 미확인'}${rep.unit !== 'person' ? ` / ${rep.usage_time || PRICE_UNIT_LABEL[rep.unit]}` : ''}` : '지정 안 됨';
          })()}
        </p>
      )}
      {warn.length > 0 && (
        <Notice tone="warn">
          {warn.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </Notice>
      )}
      <SaveBar busy={busy} />
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title={`요금 ${removed.length}개를 삭제할까요?`} body={removed.map((p) => p.name).join(', ')} confirmLabel="삭제하고 저장" danger loading={busy} onConfirm={() => (setConfirm(false), doSave())} />
    </form>
  );
}

type MenuDraft = MenuRow & { money: string };
function MenusForm({ s, info }: { s: SaunaDirectoryRow; info: PlaceInfo }) {
  const { save, busy } = useSave(s.id);
  const [rows, setRows] = useState<MenuDraft[]>(() => info.menus.map((m) => ({ ...m, money: moneyText(m) })));
  const [defCat, setDefCat] = useState<MenuCategory>('meal');
  const [defVendor, setDefVendor] = useState<VendorType | ''>('');
  const [bulkDate, setBulkDate] = useState('');
  const [confirm, setConfirm] = useState(false);
  const up = (i: number, patch: Partial<MenuDraft>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const add = () => setRows((r) => [...r, { category: defCat, name: '', amount: null, min_amount: null, max_amount: null, unit_label: null, vendor_type: defVendor || null, sale_hours: null, availability: 'on_sale', notes: null, verified_at: bulkDate || null, money: '' }]);
  const removed = info.menus.filter((p) => !rows.some((r) => r.id === p.id));
  const parsed = rows.map((r) => parseMoney(r.money));
  const warn = consistencyWarnings(s, rows.map((r, i) => ({ ...r, ...(parsed[i] ?? {}) })), info.prices).filter((w) => !w.startsWith('대표 요금'));
  const menuItems = (): MenuRow[] | null => {
    const bad = parsed.findIndex((p) => !p);
    if (bad >= 0) {
      toast.error(new Error(`메뉴 ${bad + 1}: 가격은 숫자 또는 범위(예: 3000-5000)로 입력합니다.`));
      return null;
    }
    return rows.map(({ money: _m, ...r }, i) => {
      void _m;
      return { ...r, ...parsed[i]!, name: r.name.trim(), unit_label: r.unit_label?.trim() || null, sale_hours: r.sale_hours?.trim() || null, notes: r.notes?.trim() || null, sort_order: i + 1 };
    });
  };
  const draft = useIsDraft();
  useDraftCollector('menus', () => {
    if (!rows.length) return {};
    const items = menuItems();
    return items ? { menus: { mode: 'replace', items } } : null;
  });
  const doSave = () => {
    if (draft) return;
    const items = menuItems();
    if (items) void save({ menus: { mode: 'replace', items } }, '먹거리 메뉴를 저장했습니다.');
  };
  // 엔터로 다음 메뉴 행을 바로 추가해 연속 입력합니다.
  useEffect(() => {
    const last = document.querySelector<HTMLInputElement>('[data-testid="menu-row"]:last-child input[aria-label="메뉴명"]');
    if (last && !last.value) last.focus();
  }, [rows.length]);
  return (
    <form className="admin-form" onSubmit={(e) => (e.preventDefault(), removed.length ? setConfirm(true) : doSave())}>
      <p className="admin-help">실제 판매가 확인된 메뉴만 입력합니다. 가격을 모르면 비워 두어도 메뉴는 등록됩니다. 판매가 끝난 메뉴는 ‘판매 종료’로 두면 메뉴판에서 숨겨집니다.</p>
      <div className="admin-grid">
        <Field label="새 메뉴 기본 카테고리" htmlFor="m-defcat">
          <Select id="m-defcat" value={defCat} onChange={(e) => setDefCat(e.target.value as MenuCategory)}>
            {MENU_CATEGORIES.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="새 메뉴 기본 판매처" htmlFor="m-defvendor">
          <Select id="m-defvendor" value={defVendor} onChange={(e) => setDefVendor(e.target.value as VendorType | '')}>
            <option value="">지정 안 함</option>
            {Object.entries(VENDOR_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="admin-table is-menu" role="table" aria-label="먹거리 메뉴" data-testid="menu-rows">
        <div className="admin-tr admin-th" role="row">
          <span>카테고리</span>
          <span>메뉴명</span>
          <span>가격(원)</span>
          <span>단위</span>
          <span>판매처 · 상태</span>
          <span>확인일</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={r.id ?? `n${i}`} className="admin-tr" role="row" data-testid="menu-row">
            <Select value={r.category} onChange={(e) => up(i, { category: e.target.value as MenuCategory })} aria-label="카테고리" className="h-10">
              {MENU_CATEGORIES.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Input
              value={r.name}
              onChange={(e) => up(i, { name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && i === rows.length - 1 && r.name.trim()) {
                  e.preventDefault();
                  add();
                }
              }}
              placeholder="메뉴명"
              aria-label="메뉴명"
              maxLength={40}
              className="h-10"
            />
            <MoneyInput value={r.money} onChange={(v) => up(i, { money: v })} label="가격" />
            <Input value={r.unit_label ?? ''} onChange={(e) => up(i, { unit_label: e.target.value })} placeholder="2개 등" aria-label="판매 단위" maxLength={20} className="h-10" />
            <div className="admin-pair">
              <Select value={r.vendor_type ?? ''} onChange={(e) => up(i, { vendor_type: (e.target.value || null) as VendorType | null })} aria-label="판매처" className="h-10">
                <option value="">판매처 미지정</option>
                {Object.entries(VENDOR_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <Select value={r.availability} onChange={(e) => up(i, { availability: e.target.value as MenuRow['availability'] })} aria-label="판매 상태" className="h-10">
                {Object.entries(AVAILABILITY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <Input type="date" value={r.verified_at ?? ''} onChange={(e) => up(i, { verified_at: e.target.value || null })} aria-label="정보 확인일" className="h-10" />
            <button type="button" aria-label={`${r.name || '메뉴'} 삭제`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))} className="admin-del">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={add} data-testid="add-menu">
          <Plus className="size-4" /> 메뉴 추가
        </Button>
        <span className="ml-auto flex items-center gap-2 text-[13px]">
          확인일 일괄
          <Input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} className="h-9 w-40" aria-label="확인일 일괄 적용 날짜" />
          <Button size="sm" disabled={!bulkDate} onClick={() => setRows((x) => x.map((y) => ({ ...y, verified_at: bulkDate })))}>
            모두 적용
          </Button>
        </span>
      </div>
      {warn.length > 0 && (
        <Notice tone="warn" title="확인이 필요합니다">
          {warn.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <p className="mt-1">시설·편의 탭에서 식당·매점 상태를 확인해 주세요.</p>
        </Notice>
      )}
      <SaveBar busy={busy} />
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title={`메뉴 ${removed.length}개를 삭제할까요?`} body={`${removed.map((p) => p.name).join(', ')} — 판매만 끝난 메뉴라면 삭제 대신 ‘판매 종료’로 둘 수 있습니다.`} confirmLabel="삭제하고 저장" danger loading={busy} onConfirm={() => (setConfirm(false), doSave())} />
    </form>
  );
}

// ── JSON 입력 ─────────────────────────────────────────────────────────────
function JsonForm({ s, info }: { s: SaunaDirectoryRow; info: PlaceInfo }) {
  const { save, busy } = useSave(s.id);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedPlaceJson | null>(null);
  const [replace, setReplace] = useState({ prices: false, menus: false });
  const [agree, setAgree] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const payload = useMemo<PlaceInfoPayload | null>(() => {
    if (!parsed || parsed.errors.length) return null;
    const p = structuredClone(parsed.payload);
    if (p.prices) p.prices.mode = replace.prices ? 'replace' : 'merge';
    if (p.menus) p.menus.mode = replace.menus ? 'replace' : 'merge';
    return p;
  }, [parsed, replace]);
  const diff = useMemo(() => (payload ? diffPayload(s, info, payload) : null), [payload, s, info]);
  const statusAfter = { ...s, ...(payload?.status ?? {}) };
  const warn = diff ? consistencyWarnings(statusAfter, diff.menus, diff.prices) : [];
  const deletes = diff?.rows.filter((r) => r.kind === 'delete').length ?? 0;
  const check = () => {
    const r = parsePlaceJson(text, s);
    setParsed(r);
    setReplace(r.replace);
    setAgree(false);
    setResult(null);
  };
  const submit = async () => {
    if (!payload) return;
    const r = await save(payload, 'JSON 내용을 저장했습니다.');
    if (r) {
      setResult(`요금 추가 ${r.prices.inserted} · 수정 ${r.prices.updated} · 삭제 ${r.prices.deleted} / 메뉴 추가 ${r.menus.inserted} · 수정 ${r.menus.updated} · 삭제 ${r.menus.deleted} / 운영시간 ${r.hours}행`);
      setParsed(null);
      setAgree(false);
    }
  };
  return (
    <div className="admin-form" data-testid="admin-json">
      <p className="admin-help">
        외부에서 정리한 장소 정보를 JSON으로 붙여 넣어 한 번에 입력합니다. 없는 항목과 <code>null</code> 값은 기존 정보를 그대로 둡니다. 요금·메뉴는 기본적으로 기존 목록에 병합하며, 같은 이름(요금은 조건·단위까지)이 있으면 고칩니다. 주소·좌표는 기본 정보 탭에서 바꿉니다. JSON으로 장소를 새로 만들지 않습니다.
      </p>
      <Field label="장소 정보 JSON" htmlFor="pj-text" hint={`schemaVersion 1 · placeId는 생략하거나 ${s.id}`}>
        <Textarea id="pj-text" value={text} onChange={(e) => (setText(e.target.value), setParsed(null))} className="min-h-64 font-mono text-[12px]" spellCheck={false} data-testid="json-input" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={check} disabled={!text.trim()} data-testid="json-check">
          검증하고 미리보기
        </Button>
        <Button onClick={() => (setText(sampleJson(s.id)), setParsed(null))}>입력 예시 넣기</Button>
      </div>
      {result && (
        <Notice title="저장 결과" className="mt-2">
          <p data-testid="json-result">{result}</p>
        </Notice>
      )}
      {parsed && parsed.errors.length > 0 && (
        <Notice tone="error" title={`오류 ${parsed.errors.length}건 · 저장하지 않았습니다`}>
          <ul className="list-disc pl-5" data-testid="json-errors">
            {parsed.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Notice>
      )}
      {payload && diff && (
        <section className="admin-diff" data-testid="json-preview">
          <h3>
            대상 장소: {s.name} <small className="num">({s.id})</small>
          </h3>
          {parsed!.warnings.map((w) => (
            <Notice key={w} tone="warn">
              {w}
            </Notice>
          ))}
          {(payload.prices || payload.menus) && (
            <div className="admin-replace">
              {payload.prices && (
                <label>
                  <input type="checkbox" checked={replace.prices} onChange={(e) => setReplace((r) => ({ ...r, prices: e.target.checked }))} data-testid="replace-prices" /> 요금 목록 전체 교체(목록에 없는 기존 요금 삭제)
                </label>
              )}
              {payload.menus && (
                <label>
                  <input type="checkbox" checked={replace.menus} onChange={(e) => setReplace((r) => ({ ...r, menus: e.target.checked }))} data-testid="replace-menus" /> 메뉴 목록 전체 교체(목록에 없는 기존 메뉴 삭제)
                </label>
              )}
            </div>
          )}
          {diff.rows.length === 0 ? (
            <p className="admin-help">기존 정보와 달라지는 내용이 없습니다.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>구역</th>
                  <th>항목</th>
                  <th>변경 전</th>
                  <th>변경 후</th>
                </tr>
              </thead>
              <tbody>
                {diff.rows.map((r, i) => (
                  <tr key={i} className={`is-${r.kind}`}>
                    <td>{r.section}</td>
                    <td>{r.label}</td>
                    <td>{r.before}</td>
                    <td>{r.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {warn.length > 0 && (
            <Notice tone="warn" title="확인이 필요합니다">
              {warn.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </Notice>
          )}
          <label className="admin-agree">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="json-agree" /> 대상 장소와 변경 내용을 확인했습니다{deletes > 0 ? ` (삭제 ${deletes}건 포함)` : ''}.
          </label>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!agree || diff.rows.length === 0} data-testid="json-save">
            저장
          </Button>
        </section>
      )}
    </div>
  );
}
