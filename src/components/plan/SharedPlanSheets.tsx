import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/types';
import { sanitizeForPublic } from '@/lib/floorplan/migrate';
import { facilitySummary } from '@/lib/floorplan/ops';
import type { FloorPlan } from '@/lib/types';
import type { PlaceSummary } from '@/lib/domain/places';
import { SHARED_REVISION_LABEL, type SharedPlan, type UploadSharedResult } from '@/lib/sharedPlans';
import { formatDotDate } from '@/lib/domain/dates';
import { MY_KEY } from '@/hooks/useAtlas';
import { Button, ConfirmDialog, ErrorState, LoadingBlock, Notice, Sheet } from '@/components/ui';
import { toast } from '@/stores/toast';
import { PlanSvg } from './PlanSvg';

/** 공동 도면 관련 화면이 함께 새로 고칠 쿼리 */
export const SHARED_KEY = ['sharedPlans'] as const;

/**
 * 내 작업본 → 공동 도면 올리기.
 * 올리면 바로 반영되고 기록이 남습니다. 그 사이 다른 사람이 먼저 올렸으면 덮어쓸지, 최신본을 불러올지 고르게 합니다.
 */
export function UploadSharedSheet({
  open,
  onClose,
  plan,
  place,
  beforeUpload,
  onRefreshed,
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  plan: FloorPlan;
  place: PlaceSummary | undefined;
  /** 편집기의 저장 대기분을 먼저 저장합니다. false면 중단 */
  beforeUpload?: () => Promise<boolean>;
  /** 최신 공동 도면으로 내 작업본을 덮어쓴 뒤(편집기는 다시 불러와야 함) */
  onRefreshed?: () => void;
  onUploaded?: (r: UploadSharedResult) => void;
}) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  useEffect(() => {
    if (open) setConflict(null);
  }, [open]);
  const snapshot = useMemo(() => sanitizeForPublic(plan.canvas_data), [plan.canvas_data]);
  const facilities = facilitySummary(snapshot.objects);
  const linked = Boolean(place?.sauna ?? plan.sauna_id);
  const empty = snapshot.objects.length === 0;

  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: SHARED_KEY }), qc.invalidateQueries({ queryKey: MY_KEY }), qc.invalidateQueries({ queryKey: ['plan', plan.id] })]);
  };

  const upload = async (force: boolean) => {
    setBusy(true);
    try {
      if (beforeUpload && !(await beforeUpload())) {
        toast.error(new Error('도면을 먼저 저장해야 올릴 수 있습니다.'));
        return;
      }
      const r = await api.uploadSharedPlan(plan.id, force);
      await refresh();
      toast.show(r.revision_id === null ? '공동 도면과 같은 내용이라 바뀐 것이 없습니다.' : r.created ? `${plan.floor} 공동 도면으로 등록했습니다.` : `${plan.floor} 공동 도면을 ${r.version}판으로 고쳤습니다.`);
      onUploaded?.(r);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'conflict') setConflict(e.message);
      else toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const loadLatest = async () => {
    if (!plan.shared_plan_id) return;
    setBusy(true);
    try {
      await api.checkoutSharedPlan(plan.shared_plan_id, true);
      await refresh();
      toast.show('최신 공동 도면을 불러왔습니다. 내 작업본의 올리지 않은 변경은 덮어써졌습니다.');
      onClose();
      onRefreshed?.();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      title={conflict ? '다른 사람이 먼저 수정했습니다' : '공동 도면에 올리기'}
      footer={
        conflict ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              취소
            </Button>
            {plan.shared_plan_id && (
              <Button onClick={loadLatest} loading={busy} data-testid="shared-load-latest">
                최신본 불러오기
              </Button>
            )}
            <Button variant="primary" onClick={() => upload(true)} loading={busy} data-testid="shared-force-upload">
              내 도면으로 덮어쓰기
            </Button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              취소
            </Button>
            <Button variant="primary" onClick={() => upload(false)} loading={busy} disabled={!linked || empty} data-testid="confirm-shared-upload">
              올리기
            </Button>
          </div>
        )
      }
    >
      {conflict ? (
        <div className="space-y-3 text-[14px] leading-relaxed">
          <Notice tone="warn">{conflict}</Notice>
          <p>
            <b>내 도면으로 덮어쓰기</b>: 지금 내 작업본이 공동 도면이 됩니다. 다른 사람이 고친 판은 변경 기록에 남아 관리자가 되돌릴 수 있습니다.
          </p>
          {plan.shared_plan_id && (
            <p>
              <b>최신본 불러오기</b>: 내 작업본을 최신 공동 도면으로 바꿉니다. 아직 올리지 않은 내 변경은 사라집니다.
            </p>
          )}
        </div>
      ) : (
        <>
          {!linked && <Notice tone="warn">이 장소는 아직 위치가 확정되지 않아 공동 도면에 올릴 수 없습니다.</Notice>}
          {empty && <Notice tone="warn">시설을 하나 이상 배치한 뒤 올려 주세요.</Notice>}
          <div className="mt-1 grid gap-5 sm:grid-cols-[1fr_1fr]">
            <div>
              <p className="eyebrow mb-2">올라갈 도면</p>
              <div className="aspect-[5/4] overflow-hidden rounded-md border border-line bg-[#ffffff]">
                <PlanSvg plan={snapshot} />
              </div>
              {facilities.length > 0 && <p className="mt-2 text-[12px] leading-relaxed text-mute">{facilities.map((f) => `${f.label} ${f.count}`).join(' · ')}</p>}
            </div>
            <dl className="grid h-fit grid-cols-[72px_1fr] gap-y-1.5 text-[13px]">
              <dt className="text-mute">장소</dt>
              <dd>{place?.name ?? '—'}</dd>
              <dt className="text-mute">층</dt>
              <dd>{plan.floor}</dd>
              <dt className="text-mute">제목</dt>
              <dd>{plan.title || '제목 없음'}</dd>
              <dt className="text-mute">바탕</dt>
              <dd>{plan.shared_plan_id ? `공동 도면 ${plan.shared_base_version ?? '?'}판에서 고침` : '새로 그린 도면'}</dd>
            </dl>
          </div>
          <div className="mt-5 space-y-2 text-[13px] leading-relaxed text-ink/80">
            <p>올리면 이 장소의 <b>{plan.floor}</b> 공동 도면에 바로 반영되고, 누구나 보고 이어서 고칠 수 있습니다. 같은 층 도면이 이미 있으면 그 도면을 고친 것으로 기록됩니다.</p>
            <p>누가 언제 고쳤는지 기록되며, 관리자는 이전 판으로 되돌릴 수 있습니다. 시설 배치·이름·설명과 제목, 닉네임이 공개되고 방문 기록·메모는 공개되지 않습니다.</p>
          </div>
          <Notice tone="warn" className="mt-3">
            다른 이용자의 개인정보, 사물함 비밀번호, CCTV·출입 보안 설비의 세부 정보는 적지 마세요. 공동 도면은 이용자들이 기억을 바탕으로 함께 만든 것으로, 실제 시설 구조와 다를 수 있다는 안내가 함께 표시됩니다.
          </Notice>
        </>
      )}
    </Sheet>
  );
}

/** 관리자: 공동 도면 변경 기록과 되돌리기 */
export function SharedHistorySheet({ plan, onClose }: { plan: SharedPlan | null; onClose: () => void }) {
  const qc = useQueryClient();
  const revs = useQuery({ queryKey: [...SHARED_KEY, 'revisions', plan?.id], queryFn: () => api.listSharedPlanRevisions(plan!.id), enabled: !!plan });
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const revert = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const r = await api.revertSharedPlanRevision(target);
      await qc.invalidateQueries({ queryKey: SHARED_KEY });
      toast.show(r.later_changes_undone > 0 ? `되돌렸습니다. 그 뒤의 변경 ${r.later_changes_undone}건도 함께 되돌아갔습니다.` : '되돌렸습니다.');
      setTarget(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const t = revs.data?.find((r) => r.id === target);
  return (
    <>
      <Sheet open={!!plan} onClose={onClose} title={plan ? `${plan.floor} 도면 변경 기록` : ''} size="lg">
        {revs.isLoading ? (
          <LoadingBlock />
        ) : revs.error ? (
          <ErrorState error={revs.error} onRetry={() => revs.refetch()} />
        ) : (
          <ol className="shared-history" data-testid="shared-history">
            {(revs.data ?? []).map((r) => (
              <li key={r.id} data-testid="shared-history-item" data-kind={r.kind}>
                <div>
                  <p>
                    <b className="num">{r.version}판</b> · {SHARED_REVISION_LABEL[r.kind]}
                    {r.reverted_at && <span className="text-mute"> · 되돌려짐</span>}
                  </p>
                  <p className="text-mute">
                    {[r.editor_name ?? '탈퇴한 사용자', r.editor_username && `@${r.editor_username}`, r.editor_is_admin && '관리자'].filter(Boolean).join(' ')} · {formatDotDate(r.created_at)} {r.created_at.slice(11, 16)} · 시설 {r.object_count}개
                  </p>
                  {r.before_title !== null && r.before_title !== r.after_title && <p className="text-mute">제목: {r.before_title || '없음'} → {r.after_title || '없음'}</p>}
                </div>
                {(r.kind === 'edit' || r.kind === 'revert') && (
                  <Button size="sm" variant="ghost" onClick={() => setTarget(r.id)} data-testid="shared-history-revert">
                    이 변경 전으로
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </Sheet>
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        title="이 변경 전으로 되돌릴까요?"
        body={t ? `${t.version}판 직전 상태로 복원합니다. 그 뒤의 변경도 함께 되돌아가며, 되돌리기도 새 판으로 기록됩니다.` : undefined}
        confirmLabel="되돌리기"
        loading={busy}
        onConfirm={revert}
      />
    </>
  );
}
