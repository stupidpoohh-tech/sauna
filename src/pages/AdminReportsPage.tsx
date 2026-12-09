/**
 * Moderation. Access is decided by the server (`app_admins` + `is_admin()` in RLS/RPCs);
 * this screen only reflects that answer and never grants anything by itself.
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { REPORT_REASONS, SUGGESTION_FIELDS, type Report, type Suggestion } from '@/lib/types';
import { formatDotDate } from '@/lib/domain/dates';
import { toast } from '@/stores/toast';
import { Button, EmptyState, ErrorState, LoadingBlock, PageHeader, Segmented } from '@/components/ui';

const TARGET_LABEL = { publication: '공개 탕 도면', review: '한줄평', sauna: '목욕탕 정보', profile: '공개 프로필' } as const;
const STATUS_LABEL = { open: '처리 대기', resolved: '처리됨', dismissed: '기각' } as const;

export function AdminReportsPage() {
  const admin = useQuery({ queryKey: ['isAdmin'], queryFn: () => api.isAdmin() });
  const [tab, setTab] = useState<'reports' | 'suggestions'>('reports');
  const [status, setStatus] = useState<'open' | 'all'>('open');

  if (admin.isLoading) return <LoadingBlock className="h-full" />;
  if (admin.error) return <ErrorState error={admin.error} onRetry={() => admin.refetch()} />;
  if (!admin.data) return <EmptyState title="관리자만 볼 수 있는 화면입니다" body="관리자 권한은 서버의 관리자 목록으로만 부여됩니다." />;

  return (
    <div className="mx-auto max-w-4xl px-5 pb-12 lg:px-8">
      <PageHeader eyebrow="Admin" title="신고·수정 제안 관리" className="px-0 lg:px-0" />
      <p className="mb-4 flex gap-4"><Link to="/admin/places" className="text-pine underline">장소 정보 관리 →</Link><Link to="/admin/illustrations" className="text-pine underline">외관 아카이브 관리 →</Link><Link to="/admin/analytics" className="text-pine underline">분석 대시보드 →</Link></p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented size="sm" value={tab} onChange={setTab} options={[{ value: 'reports', label: '신고' }, { value: 'suggestions', label: '정보 수정 제안' }]} />
        {tab === 'reports' && <Segmented size="sm" value={status} onChange={setStatus} options={[{ value: 'open', label: '대기' }, { value: 'all', label: '전체' }]} />}
      </div>
      {tab === 'reports' ? <Reports status={status} /> : <Suggestions />}
    </div>
  );
}

function Reports({ status }: { status: 'open' | 'all' }) {
  const q = useQuery({ queryKey: ['reports', status], queryFn: () => api.listReports(status) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <EmptyState title="신고가 없습니다" />;
  return (
    <ul className="divide-y divide-line" data-testid="report-list">
      {q.data.map((r) => (
        <ReportRow key={r.id} r={r} />
      ))}
    </ul>
  );
}

function TargetPreview({ r }: { r: Report }) {
  const q = useQuery({
    queryKey: ['reportTarget', r.target_type, r.target_id],
    queryFn: async () => {
      if (r.target_type === 'publication') {
        const p = await api.getPublication(r.target_id);
        return p ? { label: `${p.title} · ${p.sauna?.name ?? ''} (${p.status})`, to: `/explore/plans/${p.id}` } : null;
      }
      if (r.target_type === 'sauna') {
        const s = await api.getSauna(r.target_id);
        return s ? { label: `${s.name} · ${s.address ?? '주소 미등록'} (${s.visibility})`, to: `/explore/saunas/${s.id}` } : null;
      }
      const t = await api.adminReportTarget(r.target_type, r.target_id);
      if (!t) return null;
      if (r.target_type === 'profile')
        return { label: `${t.display_name} (@${t.username ?? '아이디 없음'}) · ${t.bio ?? '소개 없음'} · ${t.status === 'hidden' ? '숨김' : '공개 가능'}`, to: t.username ? `/users/${t.username}` : null };
      return { label: `${t.sauna_name} · ${t.author}: “${t.content ?? '(한줄평 없음, 평점만)'}” (${t.status === 'hidden' ? '숨김' : '게시'})`, to: `/explore/saunas/${t.sauna_id}?tab=reviews` };
    },
  });
  if (q.isLoading) return <span className="text-mute">불러오는 중…</span>;
  if (!q.data) return <span className="text-mute">대상을 찾을 수 없습니다 (삭제되었을 수 있음)</span>;
  return q.data.to ? (
    <Link to={q.data.to} className="text-pine">
      {q.data.label}
    </Link>
  ) : (
    <span>{q.data.label}</span>
  );
}

function ReportRow({ r }: { r: Report }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (action: 'hide_target' | 'restore_target' | 'dismiss') => {
    setBusy(action);
    try {
      await api.resolveReport(r.id, action);
      await Promise.all([qc.invalidateQueries({ queryKey: ['reports'] }), qc.invalidateQueries({ queryKey: ['reportTarget'] })]);
      toast.show(action === 'dismiss' ? '신고를 기각했습니다.' : action === 'hide_target' ? '대상을 숨겼습니다.' : '대상을 복구했습니다.');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="py-3.5">
      <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-mute">
        <span className="rounded-sm bg-paper px-1.5 py-0.5 text-ink">{TARGET_LABEL[r.target_type]}</span>
        <span>{REPORT_REASONS[r.reason]}</span>
        <span className="num">{formatDotDate(r.created_at)}</span>
        <span>{STATUS_LABEL[r.status]}</span>
      </div>
      <p className="mt-1 text-[14px]">
        <TargetPreview r={r} />
      </p>
      {r.detail && <p className="mt-1 text-[13px] whitespace-pre-wrap">{r.detail}</p>}
      {r.resolution && <p className="mt-1 text-[12px] text-mute">처리: {r.resolution}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {r.status === 'open' ? (
          <>
            <Button size="sm" variant="danger" loading={busy === 'hide_target'} onClick={() => act('hide_target')}>
              대상 숨기기
            </Button>
            <Button size="sm" loading={busy === 'dismiss'} onClick={() => act('dismiss')}>
              기각
            </Button>
          </>
        ) : (
          <Button size="sm" loading={busy === 'restore_target'} onClick={() => act('restore_target')}>
            대상 복구
          </Button>
        )}
      </div>
    </li>
  );
}

function Suggestions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['suggestions'], queryFn: () => api.listSuggestions() });
  const [busy, setBusy] = useState<string | null>(null);
  const resolve = async (s: Suggestion, accept: boolean) => {
    setBusy(s.id);
    try {
      await api.resolveSuggestion(s.id, accept);
      await Promise.all([qc.invalidateQueries({ queryKey: ['suggestions'] }), qc.invalidateQueries({ queryKey: ['saunas'] }), qc.invalidateQueries({ queryKey: ['sauna', s.sauna_id] })]);
      toast.show(accept ? '제안을 반영했습니다.' : '제안을 반려했습니다.');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const open = (q.data ?? []).filter((s) => s.status === 'open');
  if (!open.length) return <EmptyState title="대기 중인 수정 제안이 없습니다" />;
  return (
    <ul className="divide-y divide-line">
      {open.map((s) => (
        <li key={s.id} className="py-3.5">
          <p className="text-[14px] font-medium">
            <Link to={`/explore/saunas/${s.sauna_id}`} className="text-pine">
              {s.sauna?.name ?? s.sauna_id}
            </Link>
            <span className="ml-2 text-[12px] text-mute num">{formatDotDate(s.created_at)}</span>
          </p>
          <dl className="mt-1 grid grid-cols-[6rem_1fr] gap-x-3 gap-y-0.5 text-[13px]">
            {Object.entries(s.changes).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-mute">{SUGGESTION_FIELDS[k as keyof typeof SUGGESTION_FIELDS] ?? k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {s.note && <p className="mt-1 text-[13px] text-mute">{s.note}</p>}
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="primary" loading={busy === s.id} onClick={() => resolve(s, true)}>
              반영
            </Button>
            <Button size="sm" disabled={busy === s.id} onClick={() => resolve(s, false)}>
              반려
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
