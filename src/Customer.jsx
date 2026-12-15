import {useEffect,useRef,useState,useCallback} from 'react';
import {useParams} from 'react-router-dom';
import {sb} from './supabase.js';
import {photo} from './photo.js';
import {LANGS,T,detectLang,rep} from './i18n.js';

const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const ls={get:k=>{try{return JSON.parse(localStorage.getItem(k))}catch{return null}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};   // claves de medios de pago (las etiquetas salen de i18n)
const uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,10);
const lineKey=(id,removed=[])=>id+'|'+removed.map(x=>typeof x==='string'?x:x.id).slice().sort().join(',');
const normalizeCart=raw=>{
 if(Array.isArray(raw))return raw.filter(l=>l&&l.id&&+l.qty>0).map(l=>({id:l.id,qty:Math.min(50,Math.max(1,+l.qty)),removed:Array.isArray(l.removed)?l.removed.filter(x=>x&&x.id&&x.name):[]}));
 if(raw&&typeof raw==='object')return Object.entries(raw).filter(([,q])=>+q>0).map(([id,q])=>({id,qty:Math.min(50,+q),removed:[]}));
 return [];
};
// colores: texto legible sobre el color de marca y una variante oscura para precios
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const lum=h=>{const [r,g,b]=rgb(h).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
const onColor=h=>1.05/(lum(h)+.05)>=(lum(h)+.05)/(lum('#14171f')+.05)?'#fff':'#14171f';
const shade=(h,k)=>'#'+rgb(h).map(v=>Math.round(v*k).toString(16).padStart(2,'0')).join('');
const ini=s=>String(s||'').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase();

const IMG=<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#a39a8f" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>;
const BELL=<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>;
const Step=({q,onChange,t})=><div className="sp"><button aria-label={t.removeOne} onClick={()=>onChange(-1)}>−</button><span>{q}</span><button aria-label={t.addOne} onClick={()=>onChange(1)}>+</button></div>;
const LOCK=<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>;
const SEARCH=<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>;
const sinText=(r,lang,t)=>(r||[]).length?t.sinPrefix+' '+r.map(x=>String(x.name||'').toLocaleLowerCase(lang)).join(t.orderSeparator):'';
const STARS=({value})=><span className="stars" aria-hidden="true">{[1,2,3,4,5].map(n=><i key={n} className={n<=value?'on':''}>★</i>)}</span>;
// Reseña del cliente: aparece cuando la cuenta ya está paga. Una por mesa.
function Review({token,t,initial,onSaved}){
 const [saved,setSaved]=useState(null),[rating,setRating]=useState(0),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 const done=initial?.rating?initial:saved;
 async function send(){
  if(!rating||busy)return;
  setBusy(true);setErr('');
  const {data,error}=await sb.rpc('submit_review',{p_token:token,p_rating:rating,p_comment:note.trim()||null});
  setBusy(false);
  if(error){setErr(t.errors[error.message]||t.genericError);return}
  setSaved(data);onSaved?.(data);
 }
 if(done)return <div className="rvw">
  <h3>{t.reviewThanks}</h3>
  <STARS value={done.rating}/>
  {done.comment&&<p className="quot">“{done.comment}”</p>}
  <p className="mz">{t.reviewThanksHint}</p>
 </div>;
 return <div className="rvw">
  <h3>{t.reviewTitle}</h3>
  <p className="mz">{t.reviewHint}</p>
  <div className="stars pick" role="radiogroup" aria-label={t.yourRating}>
   {[1,2,3,4,5].map(n=><button key={n} type="button" role="radio" aria-checked={rating===n} aria-label={rep(t.rateAria,{n})} className={n<=rating?'on':''} onClick={()=>setRating(n)}>★</button>)}
  </div>
  <textarea rows={2} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder={t.reviewComment}/>
  {err&&<p className="err">{err}</p>}
  <button className="cta" disabled={!rating||busy} onClick={send}>{busy?t.reviewSending:t.reviewSend}</button>
 </div>;
}
const ALL='__all__';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const menuText=(i,cats)=>{
 const parts=[i.name,i.description,i.category,i.details,i.allergens,...(i.ingredients||[]).map(x=>x.name)];
 const tr=i.translations||{};
 for(const L of ['en','fr','it']){
  const d=tr[L];
  if(d){parts.push(d.name,d.description,d.details,d.allergens);if(d.ingredients)parts.push(...Object.values(d.ingredients))}
  const c=cats?.[i.category]?.[L];if(c)parts.push(c);
 }
 return norm(parts.filter(Boolean).join(' '));
};

const CSS=`@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=DM+Sans:wght@400;500;700&display=swap');
.c{min-height:100vh;background:#fafaf8;color:#1c1b19;font-family:'DM Sans',system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 120px;max-width:560px;margin:auto}
.c *{box-sizing:border-box}.c button{font-family:inherit;cursor:pointer;color:#1c1b19}
.c .nm,.c .sht,.c .tr strong,.c h3,.c .tx strong{font-family:'Cormorant Garamond',Georgia,serif}
.c .hd{display:flex;align-items:center;gap:12px;padding-bottom:14px;border-bottom:1px solid #e6e4df}
.c .lg{width:44px;height:44px;border-radius:6px;background:var(--ac);color:var(--on);font-weight:700;display:flex;align-items:center;justify-content:center;object-fit:cover;flex:none}
.c .nm{font-size:26px;font-weight:700;line-height:1.05;margin:0}.c .mz{font-size:13px;color:#6b6a66;letter-spacing:.02em}
.c .ic{margin-left:auto;min-width:44px;height:44px;padding:0 12px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;display:flex;align-items:center;justify-content:center;gap:6px;font-size:13px;font-weight:500}
.c .ic:disabled{opacity:.7}
.c .lgbar{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
.c .lgbar button{min-height:36px;padding:0 13px;border-radius:999px;border:1px solid #d9d6cf;background:#fff;font-size:13px;font-weight:500;color:#6b6a66;white-space:nowrap}
.c .lgbar button.on{background:var(--ac);border-color:var(--ac);color:var(--on)}
.c .tk{margin-top:16px;background:#fff;border:1px solid #e6e4df;border-radius:6px;padding:14px 16px}
.c .tr{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.c .tr strong{font-size:19px;font-weight:600}.c .tr b{color:var(--acd);font-size:15px}
.c .st{display:flex;gap:6px;margin:12px 0 6px}.c .st i{flex:1;height:3px;border-radius:2px;background:#e6e4df}.c .st i.on{background:var(--ac)}
.c .st i.now{position:relative;overflow:hidden}
.c .st i.now::after{content:'';position:absolute;top:0;bottom:0;left:0;width:40%;background:linear-gradient(90deg,transparent,var(--on),transparent);opacity:.55;transform:translateX(-150%);animation:stSweep 1.6s ease-in-out infinite}
@keyframes stSweep{from{transform:translateX(-150%)}to{transform:translateX(350%)}}
@media(prefers-reduced-motion:reduce){.c .st i.now::after{animation:none;opacity:0}}
.c .lb{display:flex;justify-content:space-between;font-size:12px;color:#6b6a66}
.c .tb{display:flex;gap:24px;margin:8px -16px 0;padding:0 16px;overflow-x:auto;border-bottom:1px solid #e6e4df;scrollbar-width:none}
.c .tb::-webkit-scrollbar{display:none}
.c .tb button{flex:none;min-height:48px;padding:0;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;font-size:15px;font-weight:500;color:#6b6a66}
.c .tb .on{color:#1c1b19;border-bottom-color:var(--ac)}
.c .srch{display:flex;align-items:center;gap:8px;margin:14px 0 0;padding:0 6px 0 12px;min-height:48px;border:1px solid #d9d6cf;border-radius:8px;background:#fff}
.c .srch-i{display:flex;color:#8a857c;flex:none}
.c .srch input{flex:1;min-width:0;border:0;outline:0;background:transparent;padding:12px 0;font:inherit;font-size:15px;color:#1c1b19}
.c .srch input::placeholder{color:#8a857c}
.c .srch input::-webkit-search-cancel-button{display:none}
.c .srch-x{flex:none;width:36px;height:36px;border:0;border-radius:6px;background:#efede8;font-size:13px}
.c .sr{margin:10px 2px 0}
.c .gt{font-family:'Cormorant Garamond',Georgia,serif;font-size:22px;font-weight:700;margin:20px 0 0;padding-bottom:4px;border-bottom:1px solid #e6e4df}
.c .empty{padding:28px 8px;text-align:center}
.c .empty p{margin:0 0 14px;font-size:14px;color:#6b6a66}
.c .cd{display:flex;gap:14px;padding:16px 0;border-bottom:1px solid #e6e4df}.c .cd.off{opacity:.6}
.c .ph{flex:none;width:88px;height:88px;border-radius:4px;border:0;padding:0;background:#efede8;display:flex;align-items:center;justify-content:center;overflow:hidden;align-self:flex-start}
.c .ph img{width:100%;height:100%;object-fit:cover}
.c .tx{flex:1;min-width:0;display:flex;flex-direction:column}.c .tx strong{font-size:21px;font-weight:700;line-height:1.1}
.c .tx p{margin:3px 0 6px;font-size:13px;color:#6b6a66;line-height:1.35}
.c .lk{align-self:flex-start;border:0;background:none;padding:0 0 6px;font-size:12px;color:#6b6a66;text-decoration:underline}
.c .rw{display:flex;align-items:center;justify-content:space-between;margin-top:auto;gap:8px;min-height:44px}
.c .pr{font-size:16px;font-weight:500;color:#1c1b19}
.c .ad{height:44px;padding:0 20px;border-radius:6px;border:1px solid var(--acd);background:#fff;color:var(--acd);font-size:14px;font-weight:500}
.c .sp{display:flex;align-items:center;gap:6px}.c .sp button{width:44px;height:44px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;font-size:20px}
.c .sp span{min-width:20px;text-align:center;font-weight:500}
.c .chip{background:#efede8;border-radius:4px;padding:6px 10px;font-size:13px}
.c .bb{position:fixed;left:0;right:0;bottom:0;height:calc(60px + env(safe-area-inset-bottom));padding:0 20px env(safe-area-inset-bottom);border:0;border-radius:0;background:var(--ac);color:var(--on);display:flex;align-items:center;justify-content:space-between;font-size:15px;font-weight:500;z-index:5}
.c .bb span:last-child{font-weight:400}
.c .ov{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20;display:flex;align-items:flex-end;justify-content:center}
.c .sh{width:100%;max-width:560px;max-height:88vh;overflow:auto;background:#fff;border-radius:12px 12px 0 0;padding:18px 18px max(22px,env(safe-area-inset-bottom))}
.c .row{display:flex;justify-content:space-between;align-items:center;gap:8px}
.c .sht{font-size:26px;font-weight:700;margin:0;line-height:1.1}.c .x{width:44px;height:44px;border-radius:6px;border:1px solid #e6e4df;background:#fff;font-size:16px}
.c .himg{width:100%;max-height:220px;object-fit:cover;border-radius:4px;margin:12px 0}
.c h3{font-size:19px;font-weight:700;margin:18px 0 6px}.c .pl{white-space:pre-line;margin:0;line-height:1.45}
.c .ln{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid #e6e4df}
.c .ings{display:grid;gap:6px;margin:8px 0 0}
.c .ing{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 10px;border:1px solid #e6e4df;border-radius:6px;font-size:15px}
.c .ing input{width:20px;height:20px;margin:0;accent-color:var(--ac)}
.c .ing.fixed{color:#6b6a66;background:#fafaf8}
.c .ing .lk2{display:inline-flex;color:#8a857c}
.c .ing-hint{margin:0 0 4px}
.c .pickrow{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}
.c textarea{width:100%;border:1px solid #d9d6cf;border-radius:6px;padding:10px;font:inherit;font-size:14px;margin:12px 0;background:#fff;color:#1c1b19}
.c .cta{width:100%;min-height:52px;border:0;border-radius:6px;background:var(--ac);color:var(--on);font-size:16px;font-weight:500;letter-spacing:.01em}.c .cta:disabled{opacity:.6}
.c .rvw{margin-top:18px;padding-top:16px;border-top:1px solid #e6e4df}
.c .stars{display:flex;gap:2px;align-items:center;margin:6px 0 2px}
.c .stars i{font-style:normal;font-size:22px;line-height:1;color:#d9d6cf}
.c .stars i.on{color:#b45309}
.c .stars.pick{gap:4px;margin:8px 0}
.c .stars.pick button{width:44px;height:44px;border:0;background:none;font-size:28px;line-height:1;color:#d9d6cf;padding:0}
.c .stars.pick button.on{color:#b45309}
.c .rvw .quot{margin:8px 0 4px;font-size:14px;color:#3f3d38;line-height:1.4}
.c .sec{width:100%;min-height:48px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;font-size:15px;font-weight:500;margin-top:10px}
.c .pays{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.c .pays button{min-height:48px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;font-size:15px;font-weight:500}.c .pays button:disabled{opacity:.6}
.c .od{padding:10px 0;border-bottom:1px solid #e6e4df}.c .err{color:#9b1c1c;margin:10px 0 0}
.c .tst-zone{position:fixed;left:50%;bottom:calc(72px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:30;width:max-content;max-width:calc(100vw - 32px);pointer-events:none}
.c .tst{display:flex;align-items:center;gap:10px;padding:10px 16px 10px 13px;border-radius:12px;background:var(--ac);color:var(--on);box-shadow:0 12px 32px -10px rgba(0,0,0,.45);font-size:14px;line-height:1.25}
.c .tst-ic{font-size:16px;font-weight:700;line-height:1;flex:none}
.c .tst b{display:block;font-weight:600}
.c .tst small{display:block;font-size:12px;font-weight:400;opacity:.85;margin-top:1px}
@media(min-width:640px){
 .c{min-height:calc(100vh - 48px);margin:24px auto;border-radius:20px;box-shadow:0 25px 80px -40px rgba(28,27,25,.5);overflow:hidden}
 .c .bb{left:50%;right:auto;transform:translateX(-50%);width:min(560px,100%);border-radius:0 0 20px 20px}
 .c .ov{align-items:center;padding:24px}
 .c .sh{border-radius:20px;max-height:82vh}
}`;

export default function Customer(){
 const {slug,table}=useParams(),K=`m:${slug}:${table}`;
 const [lang,setLang]=useState(detectLang);
 const t=T[lang]||T.es;
 const [sess,setSess]=useState(()=>ls.get(K+':s')),[menu,setMenu]=useState([]),[cart,setCart]=useState(()=>normalizeCart(ls.get(K+':c')));
 const [note,setNote]=useState(()=>ls.get(K+':n')||''),[sel,setSel]=useState(null),[draftRemoved,setDraftRemoved]=useState([]),[open,setOpen]=useState(false),[cat,setCat]=useState(null),[query,setQuery]=useState('');
 const [view,setView]=useState(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[paying,setPaying]=useState(false),[notice,setNotice]=useState(''),[closed,setClosed]=useState(false),[closedInfo,setClosedInfo]=useState(null),[toast,setToast]=useState(null),ck=useRef(ls.get(K+':k')),toastT=useRef(0);
 const flash=(msg,sub='')=>{setToast({msg,sub});clearTimeout(toastT.current);toastT.current=setTimeout(()=>setToast(null),2200)};
 const hideToast=()=>{clearTimeout(toastT.current);setToast(null)};
 const msg=e=>{
  const k=e?.message||'';
  if(k.startsWith('sin_stock:'))return rep(t.outOfStock,{name:k.slice(k.indexOf(':')+1)});
  return t.errors[k]||(k==='sin_stock'?t.outOfStock:t.genericError);
 };

 // Traducciones del contenido de la carta (si faltan, se muestra el español)
 const itemName=(i,code=lang)=>(code!=='es'&&i?.translations?.[code]?.name)||i?.name||'';
 const itemDesc=(i,code=lang)=>(code!=='es'&&i?.translations?.[code]?.description)||i?.description||'';
 const itemDetails=(i,code=lang)=>(code!=='es'&&i?.translations?.[code]?.details)||i?.details||'';
 const itemAllergens=(i,code=lang)=>(code!=='es'&&i?.translations?.[code]?.allergens)||i?.allergens||'';
 const ingName=(ing,item,code=lang)=>(code!=='es'&&item?.translations?.[code]?.ingredients?.[ing.id])||ing.name;
 const catLabel=c=>{
  if(lang!=='es'&&view?.categories?.[c]?.[lang])return view.categories[c][lang];
  return c==='Otros'?t.others:c;
 };
 const displayRemoved=(removed,item)=>removed.map(r=>({id:r.id,name:(lang!=='es'&&item?.translations?.[lang]?.ingredients?.[r.id])||item?.ingredients?.find(x=>x.id===r.id)?.name||r.name}));
 const orderItemName=x=>{const mi=menu.find(i=>i.id===x.item_id);return mi?itemName(mi):x.name};
 const orderRemoved=x=>{const mi=menu.find(i=>i.id===x.item_id);return (x.removed||[]).map(r=>({id:r.id,name:(lang!=='es'&&mi?.translations?.[lang]?.ingredients?.[r.id])||mi?.ingredients?.find(g=>g.id===r.id)?.name||r.name}))};

 const join=useCallback(async()=>{
  setClosed(false);setClosedInfo(null);
  const {data,error}=await sb.rpc('join_table',{p_slug:slug,p_table:+table});
  if(error){setErr(msg(error));return}
  setErr('');ls.set(K+':s',data);setSess(data)},[slug,table,lang]);   // eslint-disable-line react-hooks/exhaustive-deps
 const reset=(wasClosed=false,info=null)=>{ls.set(K+':s',null);ls.set(K+':c',[]);ls.set(K+':k',null);ck.current=null;setCart([]);setNote('');setView(null);setSess(null);setOpen(false);setSel(null);setNotice('');setCat(null);setQuery('');setClosed(wasClosed);setClosedInfo(wasClosed?info:null);hideToast()};
 const refresh=useCallback(async()=>{
  if(!sess)return;
  const [v,m]=await Promise.all([sb.rpc('get_session',{p_token:sess.token}),sb.rpc('get_menu',{p_token:sess.token})]);
  if(v.error){
   if(v.error.message==='sesion_invalida')return reset();   // token vencido: pedir mesa de nuevo
   return;                                                  // error de red: conservar la última vista
  }
  if(!v.data)return;
  if(v.data.status==='closed'){                             // la mesa se cerró
   const dueNow=v.data.total_cents-v.data.paid_cents;
   return reset(true,{token:sess.token,brand:v.data.brand,paid:dueNow<=0,hasOrders:(v.data.orders||[]).length>0,review:v.data.review||null});
  }
  if(v.data.total_cents-v.data.paid_cents<=0)setNotice('');
  setView(v.data);if(!m.error)setMenu(m.data)},[sess,lang]);   // eslint-disable-line react-hooks/exhaustive-deps

 useEffect(()=>{if(!sess&&!closed)join()},[sess,closed]);   // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>ls.set('m:lang',lang),[lang]);
 useEffect(()=>{
  if(!view||!Array.isArray(view.languages))return;
  if(lang!=='es'&&!view.languages.includes(lang))setLang('es');
 },[view,lang]);
 useEffect(()=>{
  const p=new URLSearchParams(location.search).get('pago');
  if(!p)return;
  setNotice(p==='ok'?t.noticeOk:p==='pend'?t.noticePend:p==='error'?t.noticeErr:'');
  const u=new URL(location.href);u.searchParams.delete('pago');history.replaceState({},'',u.pathname+u.search+u.hash);
 },[]);   // eslint-disable-line react-hooks/exhaustive-deps
 const active=!!view&&((view.orders||[]).some(o=>['pending','new','preparing'].includes(o.status))||(view.pending||[]).length>0);
 useEffect(()=>{
  if(!sess)return;refresh();
  const t=setInterval(()=>{if(!document.hidden)refresh()},active?4000:15000);
  const v=()=>{if(!document.hidden)refresh()};document.addEventListener('visibilitychange',v);
  return()=>{clearInterval(t);document.removeEventListener('visibilitychange',v)}},[sess,active,refresh]);
 useEffect(()=>ls.set(K+':c',cart),[cart]);   // el carrito sobrevive a recargas
 useEffect(()=>ls.set(K+':n',note),[note]);
 useEffect(()=>()=>clearTimeout(toastT.current),[]);

 const add=(id,d,removed=[])=>{ck.current=null;ls.set(K+':k',null);
  const key=lineKey(id,removed);
  setCart(c=>{
   const i=c.findIndex(l=>lineKey(l.id,l.removed)===key);
   if(i<0)return d>0?[...c,{id,qty:Math.min(50,d),removed}]:c;
   const q=Math.max(0,Math.min(50,c[i].qty+d));
   return q?c.map((l,j)=>j===i?{...l,qty:q}:l):c.filter((_,j)=>j!==i)})};
 const step=(key,d)=>{ck.current=null;ls.set(K+':k',null);
  setCart(c=>c.map(l=>lineKey(l.id,l.removed)===key?{...l,qty:Math.max(0,Math.min(50,l.qty+d))}:l).filter(l=>l.qty>0))};
 const lines=cart.map(l=>({...l,item:menu.find(i=>i.id===l.id)})).filter(l=>l.item);
 const count=lines.reduce((s,l)=>s+l.qty,0);
 const sub=lines.reduce((s,l)=>s+l.item.price_cents*l.qty,0);   // informativo: el total real lo calcula el servidor
 const qtyOf=id=>cart.filter(l=>l.id===id).reduce((s,l)=>s+l.qty,0);
 const openItem=id=>{hideToast();setSel(id);setDraftRemoved([])};
 const removableOf=i=>(i.ingredients||[]).filter(x=>x.removable);

 async function send(){
  if(!lines.length||busy)return;setBusy(true);
  ck.current=ck.current||uid();ls.set(K+':k',ck.current);   // misma clave en reintentos y doble toque
  const {error}=await sb.rpc('create_order',{p_token:sess.token,p_client_key:ck.current,p_items:lines.map(l=>({id:l.id,qty:l.qty,removed:l.removed.map(x=>x.id)})),p_note:note.trim()});
  setBusy(false);
  if(error){setErr(msg(error));return}   // el carrito NO se borra si falla
  ck.current=null;ls.set(K+':k',null);setCart([]);setNote('');setErr('');setOpen(false);refresh()}
 async function openCheckout(id){
  const {data,error}=await sb.functions.invoke('mp-create-checkout',{body:{payment_id:id,token:sess.token}});
  if(error){
   let detail='';
   try{const j=await error.context?.json();detail=j?.error||''}catch{}
   setErr(detail||t.payErrorStart);
   return;
  }
  if(data?.checkout_url){location.href=data.checkout_url;return}
  setErr(data?.error||t.payErrorGeneric);
 }
 async function pay(m){
  if(paying)return;
  setPaying(true);setErr('');setNotice('');
  try{
   if(m==='mp'){
    const {data,error}=await sb.rpc('request_payment',{p_token:sess.token,p_method:'mp'});
    if(error){setErr(msg(error));return}
    await openCheckout(data);
   }else{
    const {error}=await sb.rpc('request_payment',{p_token:sess.token,p_method:m});
    if(error)setErr(msg(error));
   }
  }finally{setPaying(false);refresh()}
 }
 async function resumeOnline(p){
  if(paying)return;
  setPaying(true);setErr('');
  try{await openCheckout(p.id)}finally{setPaying(false);refresh()}
 }
 async function callStaff(k){const {error}=await sb.rpc('call_staff',{p_token:sess.token,p_kind:k});setErr(error?msg(error):'');refresh()}

 if(!sess&&closed){
  const cb=closedInfo?.brand||{},cc=/^#[0-9a-fA-F]{6}$/.test(cb.color||'')?cb.color:'#1e3a5f';
  return <div className="c" style={{'--ac':cc,'--on':onColor(cc),'--acd':shade(cc,.78)}}><style>{CSS}</style>
   <h1 className="nm">{t.closedTitle}</h1>
   <p className="mz">{t.closedText}</p>
   {closedInfo?.paid&&closedInfo?.hasOrders&&<Review token={closedInfo.token} t={t} initial={closedInfo.review} onSaved={r=>setClosedInfo(c=>({...c,review:r}))}/>}
   <button className="cta" style={{marginTop:16}} onClick={()=>{setClosedInfo(null);setErr('');join()}}>{t.orderAgain}</button></div>;
 }
 if(!sess)return <div className="c" style={{'--ac':'#1e3a5f','--on':'#fff','--acd':'#1e3a5f'}}><style>{CSS}</style>
  <h1 className="nm">{t.ordersTitle}</h1><p className={err?'err':'mz'}>{err||t.connecting}</p>{err&&<button className="cta" onClick={join}>{t.retry}</button>}</div>;

 const br=view?.brand||{},color=/^#[0-9a-fA-F]{6}$/.test(br.color||'')?br.color:'#1e3a5f',name=br.name||sess.local;
 const enabledLangs=Array.isArray(view?.languages)?view.languages:[];
 const availLangs=LANGS.filter(l=>l.id==='es'||enabledLangs.includes(l.id));
 const orders=view?.orders||[],due=view?view.total_cents-view.paid_cents:0,pend=view?.pending?.[0];
 const methods=Object.keys(PL).filter(k=>k!=='mp'||view?.online);
 const act=orders.filter(o=>['new','preparing','ready'].includes(o.status)),cur=act[act.length-1];
 const stage=cur?{new:1,preparing:2,ready:3}[cur.status]:0;
 const title=cur?{new:t.titleNew,preparing:t.titlePreparing,ready:t.titleReady}[cur.status]:'';
 const STL={pending:t.pending,new:t.received,preparing:t.preparing,ready:t.ready,delivered:t.delivered};
 const cats=[...new Set(menu.map(i=>i.category||'Otros'))];
 const tabs=[ALL,...cats];
 const cc=cat===ALL||cats.includes(cat)?cat:ALL;
 const tokens=norm(query).trim().split(/\s+/).filter(Boolean);
 const searching=tokens.length>0;
 const found=searching?menu.filter(i=>{const hay=menuText(i,view?.categories);return tokens.every(x=>hay.includes(x))}):[];
 const shown=searching?found:cc===ALL?menu:menu.filter(i=>(i.category||'Otros')===cc);
 const grouped=searching||cc===ALL;
 const groups=[];
 for(const i of shown){const n=i.category||'Otros';let g=groups.find(x=>x.name===n);if(!g){g={name:n,items:[]};groups.push(g)}g.items.push(i)}
 const det=sel&&menu.find(x=>x.id===sel);
 const detIng=det?.ingredients||[],detLines=det?cart.filter(l=>l.id===det.id):[];

 return <div className="c" style={{'--ac':color,'--on':onColor(color),'--acd':shade(color,.78)}}><style>{CSS}</style>
  <div className="hd">
   {br.logo?<img className="lg" src={photo(br.logo)} alt=""/>:<div className="lg">{ini(name)}</div>}
   <div><h1 className="nm">{name}</h1><span className="mz">{t.table} {sess.table}</span></div>
   <button className="ic" aria-label={t.callWaiter} disabled={view?.call} onClick={()=>callStaff('waiter')}>{BELL}{view?.call&&<span>{t.waiterCalled}</span>}</button>
  </div>
  {availLangs.length>1&&<div className="lgbar" role="group" aria-label={t.language}>
   {availLangs.map(l=><button key={l.id} type="button" className={l.id===lang?'on':''} aria-pressed={l.id===lang} onClick={()=>setLang(l.id)}>{l.label}</button>)}
  </div>}
  {err&&!open&&<p className="err">{err}</p>}
  {notice&&!err&&!open&&<p className="mz">{notice}</p>}
  {orders.some(o=>o.status==='pending')&&!err&&!open&&<p className="mz">{t.pendingNotice}</p>}
  {cur&&<div className="tk">
   <div className="tr"><strong>{title}</strong>{cur.eta_seconds!=null&&<b>~{Math.max(1,Math.ceil(cur.eta_seconds/60))} min</b>}</div>
   <div className="st">{[1,2,3].map(n=><i key={n} className={`${stage>=n?'on':''}${stage===n&&stage<3?' now':''}`}/>)}</div>
   <div className="lb"><span>{t.received}</span><span>{t.preparing}</span><span>{t.ready}</span></div>
   {act.length>1&&<div className="mz" style={{marginTop:6}}>{rep(act.length===1?t.inProgressOne:t.inProgressMany,{n:act.length})}</div>}
  </div>}
  <div className="srch">
   <span className="srch-i" aria-hidden="true">{SEARCH}</span>
   <input type="search" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQuery('')}} placeholder={t.searchPlaceholder} aria-label={t.searchAria} autoComplete="off"/>
   {query&&<button type="button" className="srch-x" aria-label={t.clearSearchAria} onClick={()=>setQuery('')}>✕</button>}
  </div>
  {searching&&shown.length>0&&<p className="mz sr">{rep(shown.length===1?t.resultsOne:t.resultsMany,{n:shown.length,q:query.trim()})}</p>}
  {!searching&&tabs.length>1&&<div className="tb">{tabs.map(x=><button key={x} className={x===cc?'on':''} onClick={()=>setCat(x)}>{x===ALL?t.all:catLabel(x)}</button>)}</div>}
  <div style={{marginTop:!searching&&tabs.length>1?0:16}}>
  {groups.map(g=><div key={g.name}>
   {grouped&&g.name&&(g.name!=='Otros'||cats.length>1)&&<h2 className="gt">{catLabel(g.name)}</h2>}
   {g.items.map(i=>{const q=qtyOf(i.id),pick=removableOf(i).length>0,nm=itemName(i),ds=itemDesc(i);
    return <div className={'cd'+(i.available?'':' off')} key={i.id}>
     <button className="ph" aria-label={rep(t.seeItem,{name:nm})} onClick={()=>openItem(i.id)}>{i.image_path?<img src={photo(i.image_path)} alt="" loading="lazy"/>:IMG}</button>
     <div className="tx"><strong>{nm}</strong><p>{ds}</p>
      {(i.details||i.allergens)&&<button className="lk" onClick={()=>openItem(i.id)}>{t.seeContents}</button>}
      <div className="rw"><span className="pr">{money(i.price_cents)}</span>
       {!i.available?<span className="chip">{t.soldOut}</span>:pick
        ?<div className="pickrow">{q>0&&<span className="chip">{rep(t.inOrder,{n:q})}</span>}<button className="ad" onClick={()=>openItem(i.id)}>{t.choose}</button></div>
        :q===0?<button className="ad" onClick={()=>{add(i.id,1);flash(t.addedTitle,nm)}}>{t.add}</button>:<Step q={q} onChange={d=>add(i.id,d)} t={t}/>}
      </div></div></div>})}
  </div>)}
  {searching&&!shown.length&&<div className="empty">
   <p>{rep(t.noResults,{q:query.trim()})}</p>
   <button className="sec" onClick={()=>setQuery('')}>{t.clearSearch}</button>
  </div>}
  </div>
  {(count>0||orders.length>0)&&<button className="bb" onClick={()=>{hideToast();setOpen(true)}}>
   <span>{count>0?t.viewOrder:t.myAccount}</span>
   <span>{count>0?rep(count===1?t.dishesOne:t.dishesMany,{n:count,total:money(sub)}):due>0?money(due):t.paid}</span></button>}

  <div className="tst-zone" role="status" aria-live="polite">{toast&&<div className="tst">
   <span className="tst-ic" aria-hidden="true">✓</span>
   <span><b>{toast.msg}</b>{toast.sub&&<small>{toast.sub}</small>}</span>
  </div>}</div>

  {det&&<div className="ov" onClick={()=>setSel(null)}><div className="sh" onClick={e=>e.stopPropagation()}>
   <div className="row"><h2 className="sht">{itemName(det)}</h2><button className="x" aria-label={t.close} onClick={()=>setSel(null)}>✕</button></div>
   {det.image_path&&<img className="himg" src={photo(det.image_path)} alt=""/>}
   <b className="pr">{money(det.price_cents)}</b>
   {itemDesc(det)&&<p>{itemDesc(det)}</p>}
   {itemDetails(det)&&<><h3>{t.contains}</h3><p className="pl">{itemDetails(det)}</p></>}
   {itemAllergens(det)&&<><h3>{t.allergens}</h3><p className="pl">{itemAllergens(det)}</p></>}
   {detIng.length>0&&<>
    <h3>{t.ingredients}</h3>
    <p className="mz ing-hint">{t.ingHint}</p>
    <div className="ings">
     {detIng.map(x=>x.removable
      ?<label className="ing" key={x.id}><input type="checkbox" checked={!draftRemoved.includes(x.id)} onChange={e=>setDraftRemoved(r=>e.target.checked?r.filter(y=>y!==x.id):[...r,x.id])}/><span>{ingName(x,det)}</span></label>
      :<div className="ing fixed" key={x.id}><span className="lk2">{LOCK}</span><span>{ingName(x,det)}</span><span className="mz" style={{marginLeft:'auto'}}>{t.fixed}</span></div>)}
    </div>
    {draftRemoved.length>0&&<p className="mz" style={{marginBottom:0}}>{rep(t.addedWith,{x:sinText(displayRemoved(detIng.filter(x=>draftRemoved.includes(x.id)).map(x=>({id:x.id,name:x.name})),det),lang,t).toLocaleLowerCase(lang)})}</p>}
   </>}
   {!det.description&&!det.details&&!det.allergens&&!detIng.length&&<p className="mz">{t.noDetail}</p>}
   <div style={{marginTop:16}}>{!det.available?<span className="chip">{t.soldOut}</span>
    :<button className="cta" onClick={()=>{
      const removed=detIng.filter(x=>x.removable&&draftRemoved.includes(x.id)).map(x=>({id:x.id,name:x.name}));
      add(det.id,1,removed);
      setDraftRemoved([]);
      setSel(null);
      const shownRemoved=displayRemoved(removed,det);
      flash(t.addedTitle,itemName(det)+(shownRemoved.length?' · '+sinText(shownRemoved,lang,t).toLocaleLowerCase(lang):''));
     }}>{t.addToOrder}</button>}</div>
   {detLines.length>0&&<>
    <h3>{t.inYourOrder}</h3>
    {detLines.map(l=><div className="ln" key={lineKey(l.id,l.removed)}>
     <div><strong>{l.qty}× {itemName(det)}</strong>{l.removed.length>0&&<div className="mz">{sinText(displayRemoved(l.removed,det),lang,t)}</div>}</div>
     <Step q={l.qty} onChange={d=>step(lineKey(l.id,l.removed),d)} t={t}/>
    </div>)}
   </>}
  </div></div>}

  {open&&<div className="ov" onClick={()=>setOpen(false)}><div className="sh" onClick={e=>e.stopPropagation()}>
   <div className="row"><h2 className="sht">{count>0?t.yourOrder:t.myAccount}</h2><button className="x" aria-label={t.close} onClick={()=>setOpen(false)}>✕</button></div>
   {err&&<p className="err">{err}</p>}{notice&&!err&&<p className="mz">{notice}</p>}
   {orders.some(o=>o.status==='pending')&&<p className="mz">{t.pendingNotice}</p>}
   {count>0&&<>
    {lines.map(l=><div className="ln" key={lineKey(l.id,l.removed)}><div><strong>{itemName(l.item)}</strong>{l.removed.length>0&&<div className="mz">{sinText(displayRemoved(l.removed,l.item),lang,t)}</div>}<div className="mz">{money(l.item.price_cents*l.qty)}</div></div><Step q={l.qty} onChange={d=>step(lineKey(l.id,l.removed),d)} t={t}/></div>)}
    <textarea maxLength={300} rows={2} value={note} onChange={e=>setNote(e.target.value)} placeholder={t.notesPlaceholder}/>
    <button className="cta" disabled={busy} onClick={()=>send().catch(()=>{setBusy(false);setErr(t.sendError)})}>{busy?t.sending:rep(t.sendOrder,{total:money(sub)})}</button></>}
   {orders.length>0&&<>
    <h3>{t.yourOrders}</h3>
    {orders.map(o=><div className="od" key={o.id}><div className="row"><b>{money(o.total_cents)}</b><span className="chip">{STL[o.status]}{o.eta_seconds!=null&&`, ~${Math.max(1,Math.ceil(o.eta_seconds/60))} min`}</span></div>
     <div className="mz">{(o.items||[]).map(x=>`${x.qty}× ${orderItemName(x)}${(x.removed||[]).length?` (${sinText(orderRemoved(x),lang,t).toLocaleLowerCase(lang)})`:''}`).join(', ')}</div></div>)}
    {due>0?<>
     <h3>{rep(t.billLine,{total:money(due)})}</h3>
     {pend?
      pend.method==='mp'?<>
       <p>{rep(t.pendingOnline,{total:money(pend.amount_cents)})}</p>
       {pend.checkout_url
        ?<button className="cta" disabled={paying} onClick={()=>{location.href=pend.checkout_url}}>{t.goToMp}</button>
        :<button className="cta" disabled={paying} onClick={()=>resumeOnline(pend)}>{paying?t.opening:t.startOnlinePayment}</button>}
       <button className="sec" onClick={()=>refresh()}>{t.updateStatus}</button>
       <p className="mz">{t.onlineDelay}</p>
      </>
      :<p>{rep(t.pendingManual,{method:t.pay[pend.method]||PL[pend.method],total:money(pend.amount_cents)})}</p>
      :<><div className="pays">{methods.map(k=><button key={k} disabled={paying} onClick={()=>pay(k)}>{t.pay[k]}</button>)}</div>
       {view.online&&<p className="mz">{t.onlineNote}</p>}</>}
     <button className="sec" disabled={view.bill} onClick={()=>callStaff('bill')}>{view.bill?t.billRequested:t.requestBill}</button></>
     :<p><b>{t.billSettled}</b> {t.thanksVisit}</p>}
    {due<=0&&<Review token={sess.token} t={t} initial={view.review} onSaved={r=>setView(v=>({...v,review:r}))}/>}</>}
  </div></div>}
 </div>;
}
