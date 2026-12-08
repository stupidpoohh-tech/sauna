import { describe, expect, it, vi } from 'vitest';
import { createSaveQueue } from './saveQueue';
function setup() {
  let state = {planId:'a' as string|null,session:1,revision:1,savedRevision:0,gestureBase:null as unknown, value:1};
  const writes: typeof state[]=[];
  const gates: (()=>void)[]=[];
  const persist=vi.fn((s:typeof state)=>{writes.push(s);return new Promise<void>(resolve=>gates.push(resolve));});
  const save=createSaveQueue(()=>state,persist,s=>{state={...state,savedRevision:s.revision};});
  return {save,writes,gates,read:()=>state,update:(patch:Partial<typeof state>)=>{state={...state,...patch};}};
}
describe('editor save queue',()=>{
  it('serializes concurrent saves and drains edits made during the request',async()=>{
    const q=setup(); const first=q.save(); expect(q.save()).toBe(first);
    q.update({revision:2,value:2}); q.gates.shift()!();
    await Promise.resolve(); await Promise.resolve();
    expect(q.writes.map(s=>s.value)).toEqual([1,2]);
    q.gates.shift()!(); expect(await first).toBe(true); expect(q.read().savedRevision).toBe(2);
  });
  it('does not acknowledge a response for a different floor',async()=>{
    const q=setup();const pending=q.save();q.update({planId:'b',session:2,revision:0});q.gates.shift()!();
    expect(await pending).toBe(false);expect(q.read().savedRevision).toBe(0);expect(q.writes).toHaveLength(1);
  });
  it('does not acknowledge stale responses after restoring the same plan',async()=>{
    const q=setup();const pending=q.save();q.update({session:2,revision:1,value:9});q.gates.shift()!();
    expect(await pending).toBe(false);expect(q.read().savedRevision).toBe(0);
  });
  it('queues a restored session after the previous write completes',async()=>{
    const q=setup();const old=q.save();q.update({session:2,revision:1,value:9});const restored=q.save();
    q.gates.shift()!();expect(await old).toBe(false);
    await Promise.resolve();await Promise.resolve();
    expect(q.writes.map(s=>s.value)).toEqual([1,9]);q.gates.shift()!();
    expect(await restored).toBe(true);expect(q.read().savedRevision).toBe(1);
  });
  it('does not save unfinished drag geometry',async()=>{
    const q=setup();q.update({gestureBase:{}});expect(await q.save()).toBe(false);expect(q.writes).toHaveLength(0);
  });
  it('releases the queue after failure so retry can succeed',async()=>{
    let state={planId:'a',session:1,revision:1,savedRevision:0,gestureBase:null};
    const write=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const save=createSaveQueue(()=>state,write,s=>{state={...state,savedRevision:s.revision};});
    await expect(save()).rejects.toThrow('offline');expect(await save()).toBe(true);expect(write).toHaveBeenCalledTimes(2);
  });
});
