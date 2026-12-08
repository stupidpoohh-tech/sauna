import { beforeEach, describe, expect, it } from 'vitest';
import { centerOf, contentBounds, objectAABB, resizeObject, rotationFromPointer, normalizeAngle, snap } from './geometry';
import { applyShape, createObject, duplicateObjects, facilitySummary, repeatObjects, reorder } from './ops';
import { compactPlan, normalizePlan, sanitizeForPublic } from './migrate';
import { emptyPlan, type PlanObject } from './types';
import { useEditor } from '@/stores/editor';

const box = (o: Partial<PlanObject> = {}): PlanObject => ({
  id: 'a', type: 'bath', subtype: 'warm_bath', shape: 'rectangle', label: '온탕',
  x: 100, y: 100, width: 200, height: 100, rotation: 0, color: '#EBC9B9', zIndex: 1, ...o,
});

describe('geometry', () => {
  it('snaps to the grid', () => {
    expect(snap(29, 20)).toBe(20);
    expect(snap(31, 20)).toBe(40);
  });

  it('resizes from the SE handle keeping the NW corner fixed', () => {
    const r = resizeObject(box(), 'se', { x: 400, y: 260 }, { keepAspect: false, grid: null });
    expect(r).toMatchObject({ x: 100, y: 100, width: 300, height: 160 });
  });

  it('resizes a rotated object in its own frame (opposite edge stays put)', () => {
    const o = box({ rotation: 90 });
    const c = centerOf(o); // (200,150)
    // with 90° rotation the local +x axis points down; drag the east handle 50 further along it
    const r = resizeObject(o, 'e', { x: c.x, y: c.y + 150 }, { keepAspect: false, grid: null });
    expect(r.width).toBeCloseTo(250);
    expect(r.height).toBeCloseTo(100);
    // west edge (local) was at center - 100 along local x → world (200, 50); it must not move
    const nc = centerOf(r);
    expect(nc.x).toBeCloseTo(200);
    expect(nc.y - 125).toBeCloseTo(50);
  });

  it('keeps aspect for circles', () => {
    const r = resizeObject(box({ shape: 'circle', width: 100, height: 100 }), 'e', { x: 260, y: 150 }, { keepAspect: true, grid: null });
    expect(r.width).toBe(r.height);
  });

  it('never shrinks below the minimum size', () => {
    const r = resizeObject(box(), 'se', { x: 0, y: 0 }, { keepAspect: false, grid: null });
    expect(r.width).toBeGreaterThan(0);
    expect(r.height).toBeGreaterThan(0);
  });

  it('rotates in 15° steps from the pointer angle', () => {
    const o = box();
    const c = centerOf(o);
    expect(rotationFromPointer(o, { x: c.x, y: c.y - 100 }, 15)).toBe(0);
    expect(rotationFromPointer(o, { x: c.x + 100, y: c.y + 3 }, 15)).toBe(90);
    expect(rotationFromPointer(o, { x: c.x + 100, y: c.y - 90 }, 15) % 15).toBe(0);
    expect(normalizeAngle(-15)).toBe(345);
  });

  it('computes the bounding box of rotated objects', () => {
    const b = objectAABB(box({ rotation: 90 }));
    expect(b.maxX - b.minX).toBeCloseTo(100);
    expect(b.maxY - b.minY).toBeCloseTo(200);
  });
});

describe('ops', () => {
  it('creates an object centered at the point and keeps it on the sheet', () => {
    const plan = emptyPlan();
    const o = createObject('cold_bath', { x: 500, y: 400 }, plan);
    expect(centerOf(o).x).toBeCloseTo(500);
    const edge = createObject('cold_bath', { x: -300, y: 5000 }, plan);
    expect(edge.x).toBe(0);
    expect(edge.y + edge.height).toBe(plan.canvas.height);
  });

  it('repeats N items in a row that share a group', () => {
    const items = repeatObjects('standing_shower', { x: 100, y: 100 }, emptyPlan(), { count: 10, direction: 'horizontal', gap: 10 });
    expect(items).toHaveLength(10);
    expect(new Set(items.map((i) => i.groupId)).size).toBe(1);
    expect(new Set(items.map((i) => i.id)).size).toBe(10);
    expect(items[1].x - items[0].x).toBe(items[0].width + 10);
  });

  it('duplicates with fresh ids and fresh groups', () => {
    const items = repeatObjects('locker', { x: 0, y: 0 }, emptyPlan(), { count: 3, direction: 'vertical', gap: 0 });
    const dup = duplicateObjects(items, items, 20);
    expect(dup.every((d) => !items.some((i) => i.id === d.id))).toBe(true);
    expect(dup[0].groupId).not.toBe(items[0].groupId);
    expect(new Set(dup.map((d) => d.groupId)).size).toBe(1);
  });

  it('reorders layers and keeps z compact', () => {
    const objs = [box({ id: 'a', zIndex: 1 }), box({ id: 'b', zIndex: 5 }), box({ id: 'c', zIndex: 9 })];
    const front = reorder(objs, ['a'], 'front');
    expect(front.find((o) => o.id === 'a')!.zIndex).toBe(3);
    expect(front.map((o) => o.zIndex).sort()).toEqual([1, 2, 3]);
    const back = reorder(objs, ['c'], 'backward');
    expect(back.find((o) => o.id === 'c')!.zIndex).toBe(2);
  });

  it('applies circle shape as a square box around the same center', () => {
    const o = applyShape(box(), 'circle');
    expect(o.width).toBe(o.height);
    expect(centerOf(o)).toEqual(centerOf(box()));
  });

  it('summarizes facilities, excluding walls and doors', () => {
    const plan = emptyPlan();
    const objs = [
      createObject('warm_bath', { x: 100, y: 100 }, plan),
      createObject('warm_bath', { x: 300, y: 100 }, plan),
      createObject('wall', { x: 100, y: 300 }, plan),
      ...repeatObjects('standing_shower', { x: 0, y: 500 }, plan, { count: 4, direction: 'horizontal', gap: 0 }),
    ];
    const s = facilitySummary(objs);
    expect(s.find((f) => f.label === '온탕')?.count).toBe(2);
    expect(s.find((f) => f.label === '입식 샤워기')?.count).toBe(4);
    expect(s.some((f) => f.label === '벽')).toBe(false);
  });
});

describe('plan JSON', () => {
  it('normalizes broken / old documents without throwing', () => {
    const p = normalizePlan({ objects: [{ subtype: 'warm_bath', x: '10', y: 20, width: -5 }, null, 'x', { subtype: 'future_module', id: 'dup' }, { id: 'dup' }] });
    expect(p.schemaVersion).toBe(1);
    expect(p.canvas).toEqual({ width: 1000, height: 800, gridSize: 20 });
    expect(p.objects).toHaveLength(3);
    expect(p.objects[0].x).toBe(10);
    expect(p.objects[0].width).toBeGreaterThan(0);
    expect(p.objects[1].subtype).toBe('future_module'); // kept, rendered as custom
    expect(new Set(p.objects.map((o) => o.id)).size).toBe(3);
    expect(normalizePlan(null).objects).toEqual([]);
  });

  it('round-trips through compact JSON', () => {
    const plan = emptyPlan();
    plan.objects = [createObject('hot_bath', { x: 300, y: 300 }, plan)];
    const again = normalizePlan(JSON.parse(JSON.stringify(compactPlan(plan))));
    expect(again.objects[0]).toMatchObject({ subtype: 'hot_bath', x: plan.objects[0].x, width: plan.objects[0].width });
  });

  it('public snapshot drops personal rating, note and lock', () => {
    const p = sanitizeForPublic({ ...emptyPlan(), objects: [box({ personalRating: 5, personalNote: '비밀', locked: true, temperature: 41 })] });
    expect(p.objects[0]).not.toHaveProperty('personalRating');
    expect(p.objects[0]).not.toHaveProperty('personalNote');
    expect(p.objects[0]).not.toHaveProperty('locked');
    expect(p.objects[0].temperature).toBe(41);
  });
});

describe('editor history', () => {
  beforeEach(() => useEditor.getState().load('p1', emptyPlan(), { title: '', floor: '1F', zone: '', description: '' }));

  it('undoes and redoes commits', () => {
    const st = useEditor.getState();
    st.add([createObject('warm_bath', { x: 200, y: 200 }, emptyPlan())]);
    st.add(repeatObjects('standing_shower', { x: 0, y: 0 }, emptyPlan(), { count: 10, direction: 'horizontal', gap: 0 }));
    expect(useEditor.getState().doc.objects).toHaveLength(11);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.objects).toHaveLength(1);
    useEditor.getState().redo();
    expect(useEditor.getState().doc.objects).toHaveLength(11);
  });

  it('records a whole drag gesture as one history step', () => {
    const st = useEditor.getState();
    const o = createObject('cold_bath', { x: 200, y: 200 }, emptyPlan());
    st.add([o]);
    st.beginGesture();
    for (let i = 1; i <= 20; i++) useEditor.getState().live(useEditor.getState().doc.objects.map((x) => ({ ...x, x: o.x + i * 5 })));
    useEditor.getState().endGesture();
    expect(useEditor.getState().doc.objects[0].x).toBe(o.x + 100);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.objects[0].x).toBe(o.x);
  });

  it('a new edit after undo clears the redo stack', () => {
    const st = useEditor.getState();
    st.add([createObject('warm_bath', { x: 200, y: 200 }, emptyPlan())]);
    useEditor.getState().undo();
    useEditor.getState().add([createObject('hot_bath', { x: 200, y: 200 }, emptyPlan())]);
    expect(useEditor.getState().future).toHaveLength(0);
  });
});


describe('thumbnail bounds', () => {
  it('includes rotated modules, walls and distant content without moving anything', () => {
    const objects = [box({rotation:45}), box({id:'wall',type:'structure',subtype:'wall',x:1200,y:-100,width:10,height:400})];
    const before = JSON.stringify(objects);
    const b = contentBounds(objects)!;
    expect(b.minY).toBe(-100);
    expect(b.maxX).toBe(1210);
    expect(b.minX).toBeLessThan(100);
    expect(JSON.stringify(objects)).toBe(before);
  });
  it('handles empty and sparse drawings', () => {
    expect(contentBounds([])).toBeNull();
    expect(contentBounds([box()])).toEqual({minX:100,minY:100,maxX:300,maxY:200});
  });
});
