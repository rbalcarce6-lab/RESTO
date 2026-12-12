import {useEffect,useRef,useState,useCallback} from 'react';
import {useParams} from 'react-router-dom';
import {sb} from './supabase.js';
import {photo} from './photo.js';

const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const ls={get:k=>{try{return JSON.parse(localStorage.getItem(k))}catch{return null}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};
const ST={new:'Recibido',preparing:'Preparando',ready:'Listo',delivered:'Entregado'};
const ERR={mesa_cerrada:'La mesa todavía no está abierta. Pedile al mozo que la habilite.',mesa_inexistente:'No encontramos esta mesa.',limite_pedidos:'Llegaste al límite de pedidos de esta mesa.',nada_para_pagar:'No hay nada para pagar.',sesion_invalida:'La sesión de la mesa venció. Volvé a escanear el QR.',tipo_invalido:'No se pudo avisar al personal.',metodo_invalido:'Ese medio de pago no está disponible.',pagos_online_deshabilitados:'El pago online no está habilitado en este local.',ingrediente_invalido:'La carta cambió. Volvé a elegir el plato e intentá de nuevo.',pedido_invalido:'No pudimos leer el pedido. Probá de nuevo.',cantidad_invalida:'Revisá las cantidades del pedido.'};
const msg=e=>ERR[e.message]||(e.message?.startsWith('sin_stock')?'Se agotó: '+e.message.split(':')[1]:'No se pudo completar. Reintentá.');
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
const Step=({q,onChange})=><div className="sp"><button aria-label="Quitar uno" onClick={()=>onChange(-1)}>−</button><span>{q}</span><button aria-label="Agregar uno" onClick={()=>onChange(1)}>+</button></div>;
const LOCK=<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>;
const sinText=r=>(r||[]).length?'Sin '+r.map(x=>x.name.toLowerCase()).join(', '):'';

const CSS=`@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=DM+Sans:wght@400;500;700&display=swap');
.c{min-height:100vh;background:#fafaf8;color:#1c1b19;font-family:'DM Sans',system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 120px;max-width:560px;margin:auto}
.c *{box-sizing:border-box}.c button{font-family:inherit;cursor:pointer;color:#1c1b19}
.c .nm,.c .sht,.c .tr strong,.c h3,.c .tx strong{font-family:'Cormorant Garamond',Georgia,serif}
.c .hd{display:flex;align-items:center;gap:12px;padding-bottom:14px;border-bottom:1px solid #e6e4df}
.c .lg{width:44px;height:44px;border-radius:6px;background:var(--ac);color:var(--on);font-weight:700;display:flex;align-items:center;justify-content:center;object-fit:cover;flex:none}
.c .nm{font-size:26px;font-weight:700;line-height:1.05;margin:0}.c .mz{font-size:13px;color:#6b6a66;letter-spacing:.02em}
.c .ic{margin-left:auto;min-width:44px;height:44px;padding:0 12px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;display:flex;align-items:center;justify-content:center;gap:6px;font-size:13px;font-weight:500}
.c .ic:disabled{opacity:.7}
.c .tk{margin-top:16px;background:#fff;border:1px solid #e6e4df;border-radius:6px;padding:14px 16px}
.c .tr{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.c .tr strong{font-size:19px;font-weight:600}.c .tr b{color:var(--acd);font-size:15px}
.c .st{display:flex;gap:6px;margin:12px 0 6px}.c .st i{flex:1;height:3px;border-radius:2px;background:#e6e4df}.c .st i.on{background:var(--ac)}
.c .lb{display:flex;justify-content:space-between;font-size:12px;color:#6b6a66}
.c .tb{display:flex;gap:24px;margin:8px -16px 0;padding:0 16px;overflow-x:auto;border-bottom:1px solid #e6e4df}
.c .tb button{flex:none;min-height:48px;padding:0;border:0;border-bottom:2px solid transparent;background:none;font-size:15px;font-weight:500;color:#6b6a66}
.c .tb .on{color:#1c1b19;border-bottom-color:var(--ac)}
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
.c .sec{width:100%;min-height:48px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;font-size:15px;font-weight:500;margin-top:10px}
.c .pays{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.c .pays button{min-height:48px;border-radius:6px;border:1px solid #d9d6cf;background:#fff;font-size:15px;font-weight:500}.c .pays button:disabled{opacity:.6}
.c .od{padding:10px 0;border-bottom:1px solid #e6e4df}.c .err{color:#9b1c1c;margin:10px 0 0}
@media(min-width:640px){
 .c{min-height:calc(100vh - 48px);margin:24px auto;border-radius:20px;box-shadow:0 25px 80px -40px rgba(28,27,25,.5);overflow:hidden}
 .c .bb{left:50%;right:auto;transform:translateX(-50%);width:min(560px,100%);border-radius:0 0 20px 20px}
 .c .ov{align-items:center;padding:24px}
 .c .sh{border-radius:20px;max-height:82vh}
}`;

export default function Customer(){
 const {slug,table}=useParams(),K=`m:${slug}:${table}`;
 const [sess,setSess]=useState(()=>ls.get(K+':s')),[menu,setMenu]=useState([]),[cart,setCart]=useState(()=>normalizeCart(ls.get(K+':c')));
 const [note,setNote]=useState(()=>ls.get(K+':n')||''),[sel,setSel]=useState(null),[draftRemoved,setDraftRemoved]=useState([]),[open,setOpen]=useState(false),[cat,setCat]=useState(null);
 const [view,setView]=useState(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[paying,setPaying]=useState(false),[notice,setNotice]=useState(''),[closed,setClosed]=useState(false),ck=useRef(ls.get(K+':k'));

 const join=useCallback(async()=>{
  setClosed(false);
  const {data,error}=await sb.rpc('join_table',{p_slug:slug,p_table:+table});
  if(error){setErr(msg(error));return}
  setErr('');ls.set(K+':s',data);setSess(data)},[slug,table]);
 const reset=(wasClosed=false)=>{ls.set(K+':s',null);ls.set(K+':c',[]);ls.set(K+':k',null);ck.current=null;setCart([]);setNote('');setView(null);setSess(null);setOpen(false);setSel(null);setNotice('');setClosed(wasClosed)};
 const refresh=useCallback(async()=>{
  if(!sess)return;
  const [v,m]=await Promise.all([sb.rpc('get_session',{p_token:sess.token}),sb.rpc('get_menu',{p_token:sess.token})]);
  if(v.error){
   if(v.error.message==='sesion_invalida')return reset();   // token vencido: pedir mesa de nuevo
   return;                                                  // error de red: conservar la última vista
  }
  if(!v.data)return;
  if(v.data.status==='closed')return reset(true);           // la mesa se cerró
  if(v.data.total_cents-v.data.paid_cents<=0)setNotice('');
  setView(v.data);if(!m.error)setMenu(m.data)},[sess]);

 useEffect(()=>{if(!sess&&!closed)join()},[sess,closed]);
 useEffect(()=>{
  const p=new URLSearchParams(location.search).get('pago');
  if(!p)return;
  setNotice(p==='ok'?'Estamos confirmando tu pago con Mercado Pago. Puede demorar unos segundos.':p==='pend'?'Tu pago quedó pendiente en Mercado Pago.':p==='error'?'Mercado Pago no completó el pago. Podés reintentar.':'');
  const u=new URL(location.href);u.searchParams.delete('pago');history.replaceState({},'',u.pathname+u.search+u.hash);
 },[]);
 const active=!!view&&((view.orders||[]).some(o=>o.status==='new'||o.status==='preparing')||(view.pending||[]).length>0);
 useEffect(()=>{
  if(!sess)return;refresh();
  const t=setInterval(()=>{if(!document.hidden)refresh()},active?4000:15000);
  const v=()=>{if(!document.hidden)refresh()};document.addEventListener('visibilitychange',v);
  return()=>{clearInterval(t);document.removeEventListener('visibilitychange',v)}},[sess,active,refresh]);
 useEffect(()=>ls.set(K+':c',cart),[cart]);   // el carrito sobrevive a recargas
 useEffect(()=>ls.set(K+':n',note),[note]);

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
 const openItem=id=>{setSel(id);setDraftRemoved([])};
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
   setErr(detail||'No se pudo iniciar el pago online. Probá de nuevo o elegí otro medio.');
   return;
  }
  if(data?.checkout_url){location.href=data.checkout_url;return}
  setErr(data?.error||'No se pudo iniciar el pago online.');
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

 if(!sess&&closed)return <div className="c" style={{'--ac':'#1e3a5f','--on':'#fff','--acd':'#1e3a5f'}}><style>{CSS}</style>
  <h1 className="nm">Gracias por tu visita</h1>
  <p className="mz">La mesa se cerró. Si querés volver a pedir, escaneá el QR de tu mesa.</p>
  <button className="cta" style={{marginTop:16}} onClick={()=>{setErr('');join()}}>Volver a pedir</button></div>;
 if(!sess)return <div className="c" style={{'--ac':'#1e3a5f','--on':'#fff','--acd':'#1e3a5f'}}><style>{CSS}</style>
  <h1 className="nm">Pedidos</h1><p className={err?'err':'mz'}>{err||'Conectando…'}</p>{err&&<button className="cta" onClick={join}>Reintentar</button>}</div>;

 const br=view?.brand||{},color=/^#[0-9a-fA-F]{6}$/.test(br.color||'')?br.color:'#1e3a5f',name=br.name||sess.local;
 const orders=view?.orders||[],due=view?view.total_cents-view.paid_cents:0,pend=view?.pending?.[0];
 const methods=Object.entries(PL).filter(([k])=>k!=='mp'||view?.online);
 const act=orders.filter(o=>['new','preparing','ready'].includes(o.status)),cur=act[act.length-1];
 const stage=cur?{new:1,preparing:2,ready:3}[cur.status]:0;
 const title={new:'Recibimos tu pedido',preparing:'Tu pedido se está preparando',ready:'¡Tu pedido está listo!'}[cur?.status];
 const cats=[...new Set(menu.map(i=>i.category).filter(Boolean))];
 const tabs=cats.length?[...cats,...(menu.some(i=>!i.category)?['Otros']:[])]:[];
 const cc=tabs.includes(cat)?cat:tabs[0];
 const shown=tabs.length?menu.filter(i=>(i.category||'Otros')===cc):menu;
 const det=sel&&menu.find(x=>x.id===sel);
 const detIng=det?.ingredients||[],detLines=det?cart.filter(l=>l.id===det.id):[];

 return <div className="c" style={{'--ac':color,'--on':onColor(color),'--acd':shade(color,.78)}}><style>{CSS}</style>
  <div className="hd">
   {br.logo?<img className="lg" src={photo(br.logo)} alt=""/>:<div className="lg">{ini(name)}</div>}
   <div><h1 className="nm">{name}</h1><span className="mz">Mesa {sess.table}</span></div>
   <button className="ic" aria-label="Llamar al mozo" disabled={view?.call} onClick={()=>callStaff('waiter')}>{BELL}{view?.call&&<span>Mozo avisado</span>}</button>
  </div>
  {err&&!open&&<p className="err">{err}</p>}
  {notice&&!err&&!open&&<p className="mz">{notice}</p>}
  {cur&&<div className="tk">
   <div className="tr"><strong>{title}</strong>{cur.eta_seconds!=null&&<b>~{Math.max(1,Math.ceil(cur.eta_seconds/60))} min</b>}</div>
   <div className="st"><i className={stage>=1?'on':''}/><i className={stage>=2?'on':''}/><i className={stage>=3?'on':''}/></div>
   <div className="lb"><span>Recibido</span><span>Preparando</span><span>Listo</span></div>
   {act.length>1&&<div className="mz" style={{marginTop:6}}>{act.length} pedidos en curso</div>}
  </div>}
  {tabs.length>1&&<div className="tb">{tabs.map(t=><button key={t} className={t===cc?'on':''} onClick={()=>setCat(t)}>{t}</button>)}</div>}
  <div style={{marginTop:tabs.length>1?0:16}}>
  {shown.map(i=>{const q=qtyOf(i.id),pick=removableOf(i).length>0;
   return <div className={'cd'+(i.available?'':' off')} key={i.id}>
    <button className="ph" aria-label={'Ver '+i.name} onClick={()=>openItem(i.id)}>{i.image_path?<img src={photo(i.image_path)} alt="" loading="lazy"/>:IMG}</button>
    <div className="tx"><strong>{i.name}</strong><p>{i.description}</p>
     {(i.details||i.allergens)&&<button className="lk" onClick={()=>openItem(i.id)}>Ver qué contiene</button>}
     <div className="rw"><span className="pr">{money(i.price_cents)}</span>
      {!i.available?<span className="chip">Agotado</span>:pick
       ?<div className="pickrow">{q>0&&<span className="chip">{q} en pedido</span>}<button className="ad" onClick={()=>openItem(i.id)}>Elegir</button></div>
       :q===0?<button className="ad" onClick={()=>add(i.id,1)}>Agregar</button>:<Step q={q} onChange={d=>add(i.id,d)}/>}
     </div></div></div>})}
  </div>
  {(count>0||orders.length>0)&&<button className="bb" onClick={()=>setOpen(true)}>
   <span>{count>0?'Ver pedido':'Mi cuenta'}</span>
   <span>{count>0?`${count} ${count===1?'plato':'platos'}, ${money(sub)}`:due>0?money(due):'Pagada'}</span></button>}

  {det&&<div className="ov" onClick={()=>setSel(null)}><div className="sh" onClick={e=>e.stopPropagation()}>
   <div className="row"><h2 className="sht">{det.name}</h2><button className="x" aria-label="Cerrar" onClick={()=>setSel(null)}>✕</button></div>
   {det.image_path&&<img className="himg" src={photo(det.image_path)} alt=""/>}
   <b className="pr">{money(det.price_cents)}</b>
   {det.description&&<p>{det.description}</p>}
   {det.details&&<><h3>Qué contiene</h3><p className="pl">{det.details}</p></>}
   {det.allergens&&<><h3>Alérgenos</h3><p className="pl">{det.allergens}</p></>}
   {detIng.length>0&&<>
    <h3>Ingredientes</h3>
    <p className="mz ing-hint">Destildá lo que no querés. Lo que tiene candado va siempre.</p>
    <div className="ings">
     {detIng.map(x=>x.removable
      ?<label className="ing" key={x.id}><input type="checkbox" checked={!draftRemoved.includes(x.id)} onChange={e=>setDraftRemoved(r=>e.target.checked?r.filter(y=>y!==x.id):[...r,x.id])}/><span>{x.name}</span></label>
      :<div className="ing fixed" key={x.id}><span className="lk2">{LOCK}</span><span>{x.name}</span><span className="mz" style={{marginLeft:'auto'}}>fijo</span></div>)}
    </div>
    {draftRemoved.length>0&&<p className="mz" style={{marginBottom:0}}>Se agrega {sinText(detIng.filter(x=>draftRemoved.includes(x.id))).toLowerCase()}.</p>}
   </>}
   {!det.description&&!det.details&&!det.allergens&&!detIng.length&&<p className="mz">Este plato todavía no tiene detalle cargado.</p>}
   <div style={{marginTop:16}}>{!det.available?<span className="chip">Agotado</span>
    :<button className="cta" onClick={()=>{
      add(det.id,1,detIng.filter(x=>x.removable&&draftRemoved.includes(x.id)).map(x=>({id:x.id,name:x.name})));
      setDraftRemoved([]);
     }}>Agregar al pedido</button>}</div>
   {detLines.length>0&&<>
    <h3>En tu pedido</h3>
    {detLines.map(l=><div className="ln" key={lineKey(l.id,l.removed)}>
     <div><strong>{l.qty}× {det.name}</strong>{l.removed.length>0&&<div className="mz">{sinText(l.removed)}</div>}</div>
     <Step q={l.qty} onChange={d=>step(lineKey(l.id,l.removed),d)}/>
    </div>)}
   </>}
  </div></div>}

  {open&&<div className="ov" onClick={()=>setOpen(false)}><div className="sh" onClick={e=>e.stopPropagation()}>
   <div className="row"><h2 className="sht">{count>0?'Tu pedido':'Mi cuenta'}</h2><button className="x" aria-label="Cerrar" onClick={()=>setOpen(false)}>✕</button></div>
   {err&&<p className="err">{err}</p>}{notice&&!err&&<p className="mz">{notice}</p>}
   {count>0&&<>
    {lines.map(l=><div className="ln" key={lineKey(l.id,l.removed)}><div><strong>{l.item.name}</strong>{l.removed.length>0&&<div className="mz">{sinText(l.removed)}</div>}<div className="mz">{money(l.item.price_cents*l.qty)}</div></div><Step q={l.qty} onChange={d=>step(lineKey(l.id,l.removed),d)}/></div>)}
    <textarea maxLength={300} rows={2} value={note} onChange={e=>setNote(e.target.value)} placeholder="Notas para la cocina (ej: sin cebolla, bien cocida)"/>
    <button className="cta" disabled={busy} onClick={()=>send().catch(()=>{setBusy(false);setErr('No se pudo enviar. Reintentá.')})}>{busy?'Enviando…':`Enviar pedido, ${money(sub)}`}</button></>}
   {orders.length>0&&<>
    <h3>Tus pedidos</h3>
    {orders.map(o=><div className="od" key={o.id}><div className="row"><b>{money(o.total_cents)}</b><span className="chip">{ST[o.status]}{o.eta_seconds!=null&&`, ~${Math.max(1,Math.ceil(o.eta_seconds/60))} min`}</span></div>
     <div className="mz">{(o.items||[]).map(x=>`${x.qty}× ${x.name}${(x.removed||[]).length?` (${sinText(x.removed).toLowerCase()})`:''}`).join(', ')}</div></div>)}
    {due>0?<>
     <h3>Cuenta: {money(due)}</h3>
     {pend?
      pend.method==='mp'?<>
       <p>Pago online pendiente: {money(pend.amount_cents)}.</p>
       {pend.checkout_url
        ?<button className="cta" disabled={paying} onClick={()=>{location.href=pend.checkout_url}}>Ir a Mercado Pago</button>
        :<button className="cta" disabled={paying} onClick={()=>resumeOnline(pend)}>{paying?'Abriendo…':'Iniciar pago online'}</button>}
       <button className="sec" onClick={()=>refresh()}>Actualizar estado</button>
       <p className="mz">Si ya pagaste, la confirmación puede demorar unos segundos.</p>
      </>
      :<p>Pago pendiente ({PL[pend.method]}): {money(pend.amount_cents)}. Un mozo lo confirma en tu mesa o en caja.</p>
      :<><div className="pays">{methods.map(([k,v])=><button key={k} disabled={paying} onClick={()=>pay(k)}>{v}</button>)}</div>
       {view.online&&<p className="mz">Mercado Pago se acredita automáticamente. Los demás medios los confirma caja.</p>}</>}
     <button className="sec" disabled={view.bill} onClick={()=>callStaff('bill')}>{view.bill?'Cuenta pedida ✓':'Pedir la cuenta al mozo'}</button></>
     :<p><b>Cuenta saldada.</b> Gracias por tu visita.</p>}</>}
  </div></div>}
 </div>;
}
