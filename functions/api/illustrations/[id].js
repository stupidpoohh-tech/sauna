import decode, { init } from '@jsquash/webp/decode.js';
import wasm from '@jsquash/webp/codec/dec/webp_dec.wasm';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const limit = 250 * 1024;
const key = (id, version) => 'sauna-illustrations/' + id + '/cover-' + version + '.webp';
const fail = (message, status) => Response.json({message}, {status});
let ready;

async function readImage(file) {
  if (!file || file.type !== 'image/webp' || !file.size || file.size > limit) throw Error();
  const buffer = await file.arrayBuffer();
  const v = new DataView(buffer);
  const tag = n => String.fromCharCode(...new Uint8Array(buffer,n,4));
  if (tag(0)!=='RIFF' || tag(8)!=='WEBP' || v.getUint32(4,true)+8!==file.size) throw Error();
  let frames=0;
  for (let i=12;i<file.size;) {
    const chunk=tag(i), len=v.getUint32(i+4,true), p=i+8;
    if (p+len+(len%2)>file.size) throw Error();
    let w,h;
    if (chunk==='VP8 ') {
      w=v.getUint16(p+6,true)&16383; h=v.getUint16(p+8,true)&16383; frames++;
    } else if (chunk==='VP8L') {
      const bits=v.getUint32(p+1,true); w=(bits&16383)+1; h=((bits>>>14)&16383)+1; frames++;
    } else if (chunk==='VP8X') {
      if (len!==10 || v.getUint8(p)&2) throw Error();
      w=1+(v.getUint32(p+4,true)&0xffffff); h=1+(v.getUint32(p+6,true)>>>8);
    } else if (chunk!=='ALPH') throw Error();
    if (w!==undefined && (!w || !h || w>512 || h>512)) throw Error();
    i=p+len+(len%2);
  }
  if(frames!==1) throw Error();
  ready ??= init(wasm); await ready;
  const {width,height}=await decode(buffer);
  if(width>512 || height>512) throw Error();
  return {buffer,width,height};
}

export async function onRequest({request, env, params}) {
  const id=params.id;
  if (!uuid.test(id)) return fail('장소를 찾을 수 없습니다.',404);
  const get=request.method==='GET';
  if(!get && request.method!=='POST') return fail('지원하지 않는 요청입니다.',405);
  const token=request.headers.get('Authorization');
  if(!get && !/^Bearer \S+$/.test(token||'')) return fail('로그인이 필요합니다.',401);
  const url=env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const apikey=env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  if(!url || !apikey || !env.HANTANG_ASSETS) return fail('외관 아카이브 저장소 연결이 필요합니다.',503);
  const db=(path, body)=>fetch(url.replace(/\/$/,'')+'/rest/v1/'+path,{
    method:body===undefined?'GET':'POST',
    headers:{apikey,...(!get && {Authorization:token}),'Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body)
  });
  if(get) {
    const version=new URL(request.url).searchParams.get('v');
    if(!uuid.test(version||'')) return fail('이미지가 없습니다.',404);
    const row=await db('rpc/public_sauna_covers',{p_id:id});
    if(!row.ok || (await row.json())[0]?.version!==version) return fail('이미지가 없습니다.',404);
    const obj=await env.HANTANG_ASSETS.get(key(id,version));
    return obj?new Response(obj.body,{headers:{'Content-Type':'image/webp','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=3600'}}):fail('이미지가 없습니다.',404);
  }
  const admin=await db('rpc/is_admin',{});
  if(!admin.ok || await admin.json()!==true) return fail('관리자 권한이 필요합니다.',403);
  const length=Number(request.headers.get('Content-Length'));
  if(!length || length>limit+16384) return fail('요청 크기를 확인해 주세요.',413);
  const result=await db('sauna_illustrations?sauna_id=eq.'+id+'&select=revision,version,width,height,size_bytes,rights_confirmed');
  if(!result.ok) return fail('외관 아카이브 데이터베이스 설정이 필요합니다.',503);
  const old=(await result.json())[0];
  const form=await request.formData();
  if((form.get('revision')||null)!==(old?.revision??null)) return fail('다른 관리자가 수정했습니다. 새로고침해 주세요.',409);
  const action=form.get('action'), note=String(form.get('note')||'');
  if(note.length>2000 || !['upload','delete','update'].includes(action)) return fail('입력값을 확인해 주세요.',400);
  let version=old?.version??null,width=old?.width??null,height=old?.height??null,bytes=old?.size_bytes??null;
  let rights=!!old?.rights_confirmed,stage=form.get('stage');
  if(action==='upload') {
    if(form.get('rights')!=='yes') return fail('사용 권리 확인이 필요합니다.',400);
    let img;
    try { img=await readImage(form.get('image')); } catch {return fail('512px 이하의 유효한 WebP 이미지를 선택해 주세요.',400);}
    version=crypto.randomUUID(); width=img.width;height=img.height;bytes=img.buffer.byteLength;rights=true;
    await env.HANTANG_ASSETS.put(key(id,version),img.buffer,{httpMetadata:{contentType:'image/webp'}});
  } else if(action==='delete') {version=width=height=bytes=null;rights=false;stage='default';}
  stage=version?'custom':stage;
  if(!['default','planned','draft','custom'].includes(stage)||(stage==='custom'&&!version)) return fail('제작 상태를 확인해 주세요.',400);
  const saved=await db('rpc/save_sauna_cover',{p_id:id,p_revision:old?.revision??null,p_version:version,p_width:width,p_height:height,p_bytes:bytes,p_stage:stage,p_rights:rights,p_note:note});
  if(!saved.ok) {
    if(action==='upload' && saved.status<500) await env.HANTANG_ASSETS.delete(key(id,version));
    return fail('저장하지 못했습니다. 목록을 새로고침한 후 다시 시도해 주세요.',409);
  }
  if(old?.version && old.version!==version) await env.HANTANG_ASSETS.delete(key(id,old.version)).catch(()=>console.warn('Previous illustration needs cleanup',id,old.version));
  return Response.json({ok:true});
}
