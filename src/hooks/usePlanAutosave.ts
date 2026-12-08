/**
 * Autosave for the floor plan editor.
 *  - debounced save after each change, explicit save, retry with backoff on failure
 *  - local draft backup on every change (recovers after a crash/refresh)
 *  - "saved" is only shown after the server confirms the exact revision
 */
import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { compactPlan } from '@/lib/floorplan/migrate';
import { useEditor, type PlanMeta } from '@/stores/editor';
import { MY_KEY } from './useAtlas';
import type { PlanData } from '@/lib/floorplan/types';

const DRAFT_PREFIX = 'sauna-atlas:draft:';

export interface PlanDraft {
  planId: string;
  doc: PlanData;
  meta: PlanMeta;
  at: number;
}

export function readDraft(planId: string): PlanDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + planId);
    return raw ? (JSON.parse(raw) as PlanDraft) : null;
  } catch {
    return null;
  }
}

export function clearDraft(planId: string) {
  try {
    localStorage.removeItem(DRAFT_PREFIX + planId);
  } catch {
    /* ignore */
  }
}

export function usePlanAutosave(planId: string | null, delayMs = 1200) {
  const qc = useQueryClient();
  const revision = useEditor((s) => s.revision);
  const inflight = useRef<Promise<boolean> | null>(null);
  const retryTimer = useRef<number | null>(null);
  const retryDelay = useRef(2000);

  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!planId) return false;
    if (inflight.current) {
      await inflight.current;
    }
    const st = useEditor.getState();
    const rev = st.revision;
    if (rev === st.savedRevision && st.saveState !== 'error') return true;
    st.markSaving(rev);
    const run = (async () => {
      try {
        await api.updatePlan(planId, {
          canvas_data: compactPlan(st.doc),
          title: st.meta.title.trim(),
          floor: st.meta.floor.trim() || '1F',
          zone: st.meta.zone.trim(),
          description: st.meta.description.trim() || null,
        });
        useEditor.getState().markSaved(rev);
        retryDelay.current = 2000;
        if (useEditor.getState().revision === rev) clearDraft(planId);
        qc.invalidateQueries({ queryKey: MY_KEY });
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : '저장하지 못했습니다.';
        useEditor.getState().markError(msg);
        if (retryTimer.current) window.clearTimeout(retryTimer.current);
        retryTimer.current = window.setTimeout(() => void saveNow(), retryDelay.current);
        retryDelay.current = Math.min(60000, retryDelay.current * 2);
        return false;
      } finally {
        inflight.current = null;
      }
    })();
    inflight.current = run;
    return run;
  }, [planId, qc]);

  // local draft + debounced autosave
  useEffect(() => {
    if (!planId || revision === 0) return;
    const st = useEditor.getState();
    try {
      localStorage.setItem(DRAFT_PREFIX + planId, JSON.stringify({ planId, doc: st.doc, meta: st.meta, at: Date.now() } satisfies PlanDraft));
    } catch {
      /* storage full: server save still runs */
    }
    const t = window.setTimeout(() => void saveNow(), delayMs);
    return () => window.clearTimeout(t);
  }, [revision, planId, delayMs, saveNow]);

  // retry immediately when connectivity returns
  useEffect(() => {
    const onOnline = () => {
      if (useEditor.getState().saveState === 'error') void saveNow();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [saveNow]);

  // warn before closing the tab with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = useEditor.getState();
      if (s.revision !== s.savedRevision) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(
    () => () => {
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    },
    [],
  );

  return { saveNow };
}
