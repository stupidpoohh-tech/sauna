import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, CloudOff, Grid3x3, Loader2, Magnet, MoreHorizontal, MousePointerSquareDashed, Redo2, Save, Share2, Trash2, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useEditor } from '@/stores/editor';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { clearDraft, readDraft, usePlanAutosave, type PlanDraft } from '@/hooks/usePlanAutosave';
import { EditorCanvas, type CanvasHandle } from '@/components/editor/EditorCanvas';
import { Palette } from '@/components/editor/Palette';
import { Inspector } from '@/components/editor/Inspector';
import { RepeatDialog } from '@/components/editor/RepeatDialog';
import { PublishSheet } from '@/components/plan/PublishSheet';
import { Button, ConfirmDialog, ErrorState, Field, IconButton, Input, LoadingBlock,  Sheet, Textarea } from '@/components/ui';
import { getModule } from '@/lib/floorplan/modules';
import { NewFloorSheet, ZoneSelect } from '@/components/plan/PlanSheets';
import { comparePlans, type PlaceSummary } from '@/lib/domain/places';
import { zoneLabel } from '@/lib/floorplan/types';
import { normalizePlan } from '@/lib/floorplan/migrate';
import { cn } from '@/lib/cn';
import { toast } from '@/stores/toast';
import type { FloorPlan } from '@/lib/types';

export function EditorPage() {
  const { planId = '' } = useParams();
  const navigate = useNavigate();
  const planQ = useQuery({ queryKey: ['plan', planId], queryFn: () => api.getPlan(planId), staleTime: Infinity, gcTime: 0 });
  const { atlas } = useMyAtlas();
  const loadedFor = useRef<string | null>(null);
  const [draft, setDraft] = useState<PlanDraft | null>(null);

  const load = useEditor((s) => s.load);
  useLayoutEffect(() => {
    const p = planQ.data;
    if (!p || loadedFor.current === p.id) return;
    loadedFor.current = p.id;
    load(p.id, p.canvas_data, { title: p.title, floor: p.floor, zone: p.zone, description: p.description ?? '' });
    setDraft(null);
    const d = readDraft(p.id);
    if (d && (JSON.stringify(normalizePlan(d.doc)) !== JSON.stringify(p.canvas_data) || JSON.stringify(d.meta) !== JSON.stringify({ title: p.title, floor: p.floor, zone: p.zone, description: p.description ?? '' })) && d.at > Date.parse(p.updated_at)) setDraft(d);
    else if (d) clearDraft(p.id);
  }, [planQ.data, load]);

  if (planQ.isLoading) return <LoadingBlock className="h-dvh" label="평면도를 불러오는 중" />;
  if (planQ.error) return <ErrorState error={planQ.error} onRetry={() => planQ.refetch()} className="h-dvh" />;
  if (!planQ.data)
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-center">
        <p className="font-medium">평면도를 찾을 수 없습니다</p>
        <p className="text-[13px] text-mute">삭제되었거나 접근 권한이 없는 평면도입니다.</p>
        <Button onClick={() => navigate('/my/plans')}>나의 평면도로</Button>
      </div>
    );

  return <Editor key={planQ.data.id} plan={planQ.data} siblings={atlas?.data.plans.filter((x) => x.user_place_id === planQ.data!.user_place_id).sort(comparePlans) ?? []} place={atlas?.byPlaceId.get(planQ.data.user_place_id)} draft={draft} onDraftHandled={() => setDraft(null)} />;
}

function SaveIndicator() {
  const state = useEditor((s) => s.saveState);
  const err = useEditor((s) => s.saveError);
  const label =
    state === 'saving' ? '저장 중' : state === 'saved' ? '저장됨' : state === 'error' ? '저장 실패' : state === 'dirty' ? '저장 대기' : '';
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap', state === 'error' ? 'text-danger' : 'text-mute')}
      role="status"
      aria-live="polite"
      title={err ?? undefined}
      data-testid="save-state"
      data-state={state}
    >
      {state === 'saving' && <Loader2 className="size-3.5 animate-spin" />}
      {state === 'saved' && <Check className="size-3.5" />}
      {state === 'error' && <CloudOff className="size-3.5" />}
      {label}
    </span>
  );
}

function Editor({ plan, siblings, place, draft, onDraftHandled }: { plan: FloorPlan; siblings: FloorPlan[]; place: PlaceSummary | undefined; draft: PlanDraft | null; onDraftHandled: () => void }) {
  const navigate = useNavigate();
  const canvas = useRef<CanvasHandle>(null);
  const { saveNow } = usePlanAutosave(plan.id);
  const st = useEditor;
  const meta = useEditor((s) => s.meta);
  const selection = useEditor((s) => s.selection);
  const armed = useEditor((s) => s.armed);
  const snapOn = useEditor((s) => s.snap);
  const multi = useEditor((s) => s.multiSelect);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const saveState = useEditor((s) => s.saveState);
  const objectCount = useEditor((s) => s.doc.objects.length);
  const [repeatOpen, setRepeatOpen] = useState<{ subtype: string | null } | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const [floorOpen, setFloorOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const myPubs = useQuery({ queryKey: ['myPubs'], queryFn: () => api.myPublications() });
  const publication = myPubs.data?.find((p) => p.floor_plan_id === plan.id) ?? null;

  const backTo = `/my/saunas/${plan.user_place_id}`;

  // block in-app navigation while unsaved; try saving first
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const s = useEditor.getState();
    return currentLocation.pathname !== nextLocation.pathname && s.revision !== s.savedRevision;
  });
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void saveNow().then((ok) => {
      if (ok) blocker.proceed();
    });
  }, [blocker, saveNow]);

  // keyboard shortcuts (desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const s = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveNow();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        s.duplicate(s.selection);
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        s.select(s.doc.objects.map((o) => o.id));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.selection.length) {
          e.preventDefault();
          s.remove(s.selection);
        }
      } else if (e.key === 'Escape') {
        s.arm(null);
        s.clearSelection();
      } else if (e.key.startsWith('Arrow') && s.selection.length) {
        e.preventDefault();
        const step = e.shiftKey ? s.doc.canvas.gridSize : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const sel = new Set(s.selection);
        s.commit(s.doc.objects.map((o) => (sel.has(o.id) && !o.locked ? { ...o, x: o.x + dx, y: o.y + dy } : o)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveNow]);

  const switchTo = useCallback(
    async (id: string) => {
      if (id === plan.id) return;
      const ok = await saveNow();
      if (!ok) {
        toast.error(new Error('현재 층을 저장하지 못해 이동하지 않았습니다.'));
        return;
      }
      navigate(`/editor/${id}`, { replace: true });
    },
    [plan.id, saveNow, navigate],
  );

  const deletePlan = useMyMutation(() => api.deletePlan(plan.id), {
    success: '평면도를 삭제했습니다.',
    onSuccess: () => {
      clearDraft(plan.id);
      useEditor.getState().load('', useEditor.getState().doc, useEditor.getState().meta); // reset revisions so blocker lets us go
      navigate(backTo, { replace: true });
    },
  });

  const armedDef = armed ? getModule(armed.subtype) : null;
  const floorLabel = [meta.floor, zoneLabel(meta.zone)].filter(Boolean).join(' · ');

  return (
    <div className="editor-workspace flex h-dvh flex-col bg-paper" data-testid="editor">
      {/* top bar */}
      <header className="safe-top flex items-center gap-1 border-b border-line bg-surface px-1.5 py-1">
        <IconButton label="뒤로가기" onClick={() => navigate(backTo)}>
          <ArrowLeft className="size-5" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => setMetaOpen(true)} className="block w-full min-w-0 rounded-md px-1.5 pt-0.5 text-left hover:bg-ink/5" data-testid="plan-title">
            <span className="block text-[10px] font-bold tracking-widest text-pine">탕 설계소</span><span className="block truncate text-[14px] font-semibold">{meta.title || place?.name || '평면도'}</span>
          </button>
          <div className="flex min-w-0 items-center gap-1.5 px-1.5 text-[11px] text-mute">
            {meta.title && place?.name && <span className="truncate">{place.name}</span>}
            <SaveIndicator />
          </div>
        </div>
        <IconButton label="실행 취소" disabled={!canUndo} onClick={() => st.getState().undo()}>
          <Undo2 className="size-5" />
        </IconButton>
        <IconButton label="다시 실행" disabled={!canRedo} onClick={() => st.getState().redo()}>
          <Redo2 className="size-5" />
        </IconButton>
        <span className="ml-0.5 hidden sm:block">
          <Button size="sm" variant={saveState === 'error' ? 'danger' : 'primary'} onClick={() => void saveNow()}>
            <Save className="size-4" /> 저장
          </Button>
        </span>
        <IconButton label="저장" onClick={() => void saveNow()} className="sm:hidden">
          <Save className="size-5" />
        </IconButton>
        <IconButton label="더보기" onClick={() => setMenuOpen(true)}>
          <MoreHorizontal className="size-5" />
        </IconButton>
      </header>

      {/* floor / zone switcher */}
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-line bg-surface px-2 py-1.5" data-testid="floor-tabs">
        {siblings.map((p) => {
          const active = p.id === plan.id;
          const label = active ? floorLabel : [p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ');
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => void switchTo(p.id)}
              className={cn('h-8 shrink-0 rounded-md border px-3 text-[13px] whitespace-nowrap', active ? 'border-ink bg-ink text-white' : 'border-line-strong text-ink')}
              aria-current={active ? 'true' : undefined}
            >
              {label || '1F'}
            </button>
          );
        })}
        <button type="button" onClick={() => setFloorOpen(true)} className="h-8 shrink-0 rounded-md px-3 text-[13px] whitespace-nowrap text-pine hover:bg-pine-soft">
          + 층·공간 추가
        </button>
      </div>

      {draft && (
        <div className="editor-draft border-b border-wood bg-[#faf5ec] px-3 py-2 text-[13px] text-[#6b5638]">
          저장되지 않은 변경사항이 이 기기에 남아 있습니다 ({new Date(draft.at).toLocaleString('ko-KR')}).
          <span className="ml-2 inline-flex gap-2">
            <button
              type="button"
              className="font-medium underline"
              onClick={() => {
                useEditor.getState().load(plan.id, normalizePlan(draft.doc), draft.meta);
                useEditor.getState().setMeta({});
                onDraftHandled();
              }}
            >
              복구
            </button>
            <button
              type="button"
              className="underline"
              onClick={() => {
                clearDraft(plan.id);
                onDraftHandled();
              }}
            >
              버리기
            </button>
          </span>
        </div>
      )}

      <div className="editor-workbench flex min-h-0 flex-1">
        <div className="editor-stage relative min-w-0 flex-1">
          <EditorCanvas ref={canvas} />
          <div className="absolute top-2 left-2 flex flex-col overflow-hidden rounded-md border border-line bg-surface/95 shadow-float">
            <IconButton label={snapOn ? '격자 스냅 끄기' : '격자 스냅 켜기'} active={snapOn} onClick={() => st.getState().setSnap(!snapOn)}>
              <Magnet className="size-4" />
            </IconButton>
            <IconButton label={multi ? '다중 선택 끄기' : '다중 선택'} active={multi} onClick={() => st.getState().setMultiSelect(!multi)}>
              <MousePointerSquareDashed className="size-4" />
            </IconButton>
          </div>
          {objectCount === 0 && !armed && (
            <div className="pointer-events-none absolute inset-x-0 top-1/3 mx-auto max-w-xs text-center text-[13px] leading-relaxed text-mute">
              팔레트에서 시설을 끌어 놓거나,
              <br />
              시설을 누른 뒤 원하는 위치를 탭하세요.
            </div>
          )}
        </div>
        {selection.length > 0 && (
          <aside className="hidden w-[320px] shrink-0 overflow-y-auto border-l border-line bg-surface lg:block">
            <Inspector onClose={() => st.getState().clearSelection()} onRepeatFrom={(s) => setRepeatOpen({ subtype: s })} />
          </aside>
        )}
      </div>

      {/* bottom: armed hint / inspector (mobile) / palette */}
      <div className="editor-library safe-bottom border-t border-line bg-surface">
        {armedDef && (
          <div className="flex items-center gap-2 border-b border-line bg-pine-soft/60 px-3 py-2 text-[13px]" data-testid="armed-hint">
            <Grid3x3 className="size-4 text-pine" />
            <span className="flex-1">
              캔버스를 탭하면 <b>{armedDef.label}</b>이(가) 놓입니다.
            </span>
            <button type="button" className="font-medium text-pine" onClick={() => canvas.current?.placeAt(armedDef.subtype, canvas.current.viewportCenter())}>
              가운데에 놓기
            </button>
            <button type="button" className="text-mute" onClick={() => st.getState().arm(null)}>
              취소
            </button>
          </div>
        )}
        {selection.length > 0 && (
          <div className="max-h-[42dvh] overflow-y-auto lg:hidden">
            <Inspector onClose={() => st.getState().clearSelection()} onRepeatFrom={(s) => setRepeatOpen({ subtype: s })} />
          </div>
        )}
        <Palette canvas={canvas} onRepeat={() => setRepeatOpen({ subtype: null })} className={selection.length > 0 ? 'hidden lg:block' : ''} />
      </div>

      <RepeatDialog open={Boolean(repeatOpen)} initialSubtype={repeatOpen?.subtype ?? null} onClose={() => setRepeatOpen(null)} origin={() => canvas.current?.viewportCenter() ?? { x: 500, y: 400 }} />
      <MetaSheet open={metaOpen} onClose={() => setMetaOpen(false)} />
      <NewFloorSheet open={floorOpen} onClose={() => setFloorOpen(false)} placeId={plan.user_place_id} beforeCreate={saveNow} order={siblings.length} />
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="평면도">
        <div className="-mx-2 flex flex-col">
          <MenuItem
            icon={<Share2 className="size-4" />}
            label={publication?.status === 'published' ? '공개본 업데이트 · 공개 설정' : '공개하기'}
            onClick={() => {
              setMenuOpen(false);
              setPublishOpen(true);
            }}
          />
          {publication?.status === 'published' && (
            <MenuItem
              icon={<Share2 className="size-4" />}
              label="공개 취소"
              onClick={async () => {
                setMenuOpen(false);
                try {
                  await api.unpublish(publication.id);
                  await myPubs.refetch();
                  toast.show('공개를 취소했습니다.');
                } catch (e) {
                  toast.error(e);
                }
              }}
            />
          )}
          <MenuItem icon={<Grid3x3 className="size-4" />} label="정보 편집 (제목·층·공간)" onClick={() => (setMenuOpen(false), setMetaOpen(true))} />
          <MenuItem icon={<Trash2 className="size-4 text-danger" />} label="이 평면도 삭제" onClick={() => (setMenuOpen(false), setDeleteOpen(true))} danger />
        </div>
        {publication && (
          <p className="mt-3 text-[12px] text-mute">
            {publication.status === 'published' ? `공개 중 · 버전 ${publication.version}` : publication.status === 'hidden' ? '관리자가 비공개 처리함' : '공개 취소됨'}
            {publication.status === 'published' && (
              <>
                {' · '}
                <Link className="underline" to={`/explore/plans/${publication.id}`}>
                  공개본 보기
                </Link>
              </>
            )}
          </p>
        )}
      </Sheet>
      <PublishSheet
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        plan={{ ...plan, canvas_data: useEditor.getState().doc, title: meta.title, floor: meta.floor, zone: meta.zone, description: meta.description }}
        place={place}
        publication={publication}
        beforePublish={saveNow}
      />
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="평면도를 삭제할까요?"
        body={publication?.status === 'published' ? '개인 원본이 삭제됩니다. 이미 공개된 스냅샷은 남아 있으며, 나의 평면도 화면에서 공개 취소할 수 있습니다.' : '삭제한 평면도는 되돌릴 수 없습니다.'}
        confirmLabel="삭제"
        danger
        loading={deletePlan.isPending}
        onConfirm={() => deletePlan.mutate(undefined)}
      />
    </div>
  );
}

function MenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn('flex h-12 items-center gap-3 rounded-md px-3 text-left text-[14px] hover:bg-ink/5', danger && 'text-danger')}>
      {icon}
      {label}
    </button>
  );
}

function MetaSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const meta = useEditor((s) => s.meta);
  const [m, setM] = useState(meta);
  useEffect(() => {
    if (open) setM(useEditor.getState().meta);
  }, [open]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="평면도 정보"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button
            variant="primary"
            disabled={!m.floor.trim()}
            onClick={() => {
              useEditor.getState().setMeta(m);
              onClose();
            }}
          >
            적용
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="제목" htmlFor="meta-title" optional>
          <Input id="meta-title" value={m.title} maxLength={80} onChange={(e) => setM({ ...m, title: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="층" htmlFor="meta-floor">
            <Input id="meta-floor" value={m.floor} maxLength={20} onChange={(e) => setM({ ...m, floor: e.target.value })} placeholder="B1, 1F, 2F" />
          </Field>
          <Field label="공간 구분" htmlFor="meta-zone">
            <ZoneSelect id="meta-zone" value={m.zone} onChange={(zone) => setM({ ...m, zone })} />
          </Field>
        </div>
        <Field label="메모" htmlFor="meta-desc" optional hint="개인 원본에만 저장됩니다. 공개할 때 설명으로 가져올 수 있습니다.">
          <Textarea id="meta-desc" value={m.description} maxLength={2000} onChange={(e) => setM({ ...m, description: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  );
}
