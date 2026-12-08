/**
 * Floor plan editor state: document, selection, undo/redo history and save status.
 * Continuous gestures (drag, resize, rotate) update the document live and are recorded as a
 * single history entry when the gesture ends.
 */
import { create } from 'zustand';
import { duplicateObjects, reorder, type LayerMove } from '@/lib/floorplan/ops';
import type { PlanData, PlanObject, ShapeKind } from '@/lib/floorplan/types';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface PlanMeta {
  title: string;
  floor: string;
  zone: string;
  description: string;
}

const HISTORY_LIMIT = 120;

interface EditorState {
  planId: string | null;
  session: number;
  doc: PlanData;
  meta: PlanMeta;
  past: PlanData[];
  future: PlanData[];
  selection: string[];
  snap: boolean;
  multiSelect: boolean;
  armed: { subtype: string; shape?: ShapeKind } | null;
  /** increments on every document/meta change (drives autosave) */
  revision: number;
  savedRevision: number;
  saveState: SaveState;
  saveError: string | null;
  lastSavedAt: number | null;
  gestureBase: PlanData | null;

  load: (planId: string, doc: PlanData, meta: PlanMeta) => void;
  setMeta: (patch: Partial<PlanMeta>) => void;
  commit: (objects: PlanObject[]) => void;
  beginGesture: () => void;
  live: (objects: PlanObject[]) => void;
  endGesture: () => void;
  cancelGesture: () => void;
  undo: () => void;
  redo: () => void;

  select: (ids: string[]) => void;
  toggleSelect: (id: string) => void;
  clearSelection: () => void;
  selectGroup: (groupId: string) => void;

  add: (objs: PlanObject[]) => void;
  update: (id: string, patch: Partial<PlanObject>) => void;
  updateMany: (ids: string[], patch: Partial<PlanObject>) => void;
  remove: (ids: string[]) => void;
  duplicate: (ids: string[]) => void;
  layer: (ids: string[], move: LayerMove) => void;

  setSnap: (v: boolean) => void;
  setMultiSelect: (v: boolean) => void;
  arm: (a: EditorState['armed']) => void;

  markSaving: (revision: number) => void;
  markSaved: (revision: number) => void;
  markError: (msg: string) => void;
}

const sameObjects = (a: PlanData, b: PlanData) => a.objects === b.objects;

export const useEditor = create<EditorState>((set, get) => {
  const pushHistory = (prev: PlanData) => {
    const past = [...get().past, prev];
    if (past.length > HISTORY_LIMIT) past.shift();
    return past;
  };
  const changed = () => {
    const revision = get().revision + 1;
    return { revision, saveState: 'dirty' as SaveState };
  };

  return {
    planId: null,
    session: 0,
    doc: { schemaVersion: 1, canvas: { width: 1000, height: 800, gridSize: 20 }, objects: [] },
    meta: { title: '', floor: '1F', zone: '', description: '' },
    past: [],
    future: [],
    selection: [],
    snap: true,
    multiSelect: false,
    armed: null,
    revision: 0,
    savedRevision: 0,
    saveState: 'idle',
    saveError: null,
    lastSavedAt: null,
    gestureBase: null,

    load: (planId, doc, meta) =>
      set({ session: get().session + 1, planId, doc, meta, multiSelect: false, lastSavedAt: null, past: [], future: [], selection: [], armed: null, revision: 0, savedRevision: 0, saveState: 'idle', saveError: null, gestureBase: null }),

    setMeta: (patch) => set({ meta: { ...get().meta, ...patch }, ...changed() }),

    commit: (objects) => {
      const prev = get().doc;
      set({ doc: { ...prev, objects }, past: pushHistory(prev), future: [], ...changed() });
    },

    beginGesture: () => set({ gestureBase: get().doc }),
    live: (objects) => set({ doc: { ...get().doc, objects } }),
    endGesture: () => {
      const base = get().gestureBase;
      if (!base) return;
      if (sameObjects(base, get().doc)) {
        set({ gestureBase: null });
        return;
      }
      set({ past: pushHistory(base), future: [], gestureBase: null, ...changed() });
    },
    cancelGesture: () => {
      const base = get().gestureBase;
      if (base) set({ doc: base, gestureBase: null });
    },

    undo: () => {
      const { past, doc, future } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      const ids = new Set(prev.objects.map((o) => o.id));
      set({ doc: prev, past: past.slice(0, -1), future: [doc, ...future], selection: get().selection.filter((id) => ids.has(id)), ...changed() });
    },
    redo: () => {
      const { past, doc, future } = get();
      if (!future.length) return;
      const next = future[0];
      const ids = new Set(next.objects.map((o) => o.id));
      set({ doc: next, past: [...past, doc], future: future.slice(1), selection: get().selection.filter((id) => ids.has(id)), ...changed() });
    },

    select: (ids) => set({ selection: ids }),
    toggleSelect: (id) => {
      const s = get().selection;
      set({ selection: s.includes(id) ? s.filter((x) => x !== id) : [...s, id] });
    },
    clearSelection: () => set({ selection: [] }),
    selectGroup: (groupId) => set({ selection: get().doc.objects.filter((o) => o.groupId === groupId).map((o) => o.id) }),

    add: (objs) => {
      get().commit([...get().doc.objects, ...objs]);
      set({ selection: objs.map((o) => o.id) });
    },
    update: (id, patch) => get().commit(get().doc.objects.map((o) => (o.id === id ? { ...o, ...patch } : o))),
    updateMany: (ids, patch) => {
      const s = new Set(ids);
      get().commit(get().doc.objects.map((o) => (s.has(o.id) ? { ...o, ...patch } : o)));
    },
    remove: (ids) => {
      const s = new Set(ids);
      const removable = get().doc.objects.filter((o) => s.has(o.id) && !o.locked);
      if (!removable.length) return;
      const r = new Set(removable.map((o) => o.id));
      get().commit(get().doc.objects.filter((o) => !r.has(o.id)));
      set({ selection: get().selection.filter((id) => !r.has(id)) });
    },
    duplicate: (ids) => {
      const s = new Set(ids);
      const src = get().doc.objects.filter((o) => s.has(o.id));
      if (!src.length) return;
      const copies = duplicateObjects(src, get().doc.objects, get().doc.canvas.gridSize);
      get().add(copies);
    },
    layer: (ids, move) => get().commit(reorder(get().doc.objects, ids, move)),

    setSnap: (snap) => set({ snap }),
    setMultiSelect: (multiSelect) => set({ multiSelect }),
    arm: (armed) => set({ armed, selection: armed ? [] : get().selection }),

    markSaving: () => set({ saveState: 'saving', saveError: null }),
    markSaved: (revision) =>
      set({
        savedRevision: revision,
        saveState: get().revision === revision ? 'saved' : 'dirty',
        lastSavedAt: Date.now(),
        saveError: null,
      }),
    markError: (msg) => set({ saveState: 'error', saveError: msg }),
  };
});
