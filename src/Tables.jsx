import {useEffect,useState,useCallback} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {sb} from './supabase.js';
import {printQr} from './print.js';
import {tableUrl,isLocalUrl} from './publicUrl.js';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',waiter:'Mozo'};
const ERR={
 no_autorizado:'No tenés permiso para hacer esa acción.',
 saldo_pendiente:'La mesa tiene saldo pendiente. Solo el dueño puede cerrarla.',
 pago_no_pendiente:'Ese pago ya fue confirmado o anulado.',
 pago_inexistente:'Ese pago ya no existe.',
 mesa_inexistente:'La mesa no existe.'
};
const msg=e=>ERR[e.message]||e.message;

export default function Tables({local,role}){
 const [tbs,setTbs]=useState([]),[ses,setSes]=useState([]),[loc,setLoc]=useState(null),[qr,setQr]=useState(null),[err,setErr]=useState('');
 const load=useCallback(async()=>{
  const [a,b,c]=await Promise.all([
   sb.from('tables').select('id,number').eq('local_id',local).order('number'),
   sb.from('table_sessions').select('id,table_id,call_at,bill_at,orders(total_cents,status),payments(*)').eq('local_id',local).eq('status','open'),
   sb.from('locals').select('slug,name').eq('id',local).single()]);
  const error=a.error||b.error||c.error;
  if(error)return setErr(msg(error));
  setTbs(a.data||[]);setSes(b.data||[]);setLoc(c.data)},[local]);
 useEffect(()=>{
  load();
  const expire=async()=>{const {error}=await sb.rpc('expire_stale_sessions',{p_local:local});if(error)setErr(msg(error));load()};
  expire();const ex=setInterval(expire,600000);const ch=sb.channel('t-'+local);
  ['orders','payments','table_sessions'].forEach(t=>ch.on('postgres_changes',{event:'*',schema:'public',table:t,filter:`local_id=eq.${local}`},load));
  ch.subscribe();const p=setInterval(load,30000);
  return()=>{sb.removeChannel(ch);clearInterval(p);clearInterval(ex)}},[local,load]);
 const call=async(fn,args)=>{const {error}=await sb.rpc(fn,args);setErr(error?msg(error):'');load()};
 const attention=ses.filter(x=>x.call_at||x.bill_at);
 return <div className="tables-page">
  <div className="page-head">
   <div>
    <span className="overline">Salón</span>
    <h1>Mesas y caja</h1>
    <p>Se actualiza automáticamente · {ROLES[role]||role}</p>
   </div>
   <div className="page-tools"><button onClick={load}>Actualizar</button></div>
  </div>
  {err&&<p className="err">{err}</p>}
  {attention.length>0&&<div className="warn">🔔 Mesas que piden atención: {attention.map(x=>tbs.find(t=>t.id===x.table_id)?.number).join(', ')}</div>}
  <div className="tables-grid">
   {tbs.map(t=>{
    const s=ses.find(x=>x.table_id===t.id),canCash=role==='owner'||role==='cashier';
    const total=s?(s.orders||[]).filter(o=>o.status!=='cancelled').reduce((a,o)=>a+o.total_cents,0):0;
    const paid=s?(s.payments||[]).filter(p=>p.status==='paid').reduce((a,p)=>a+p.amount_cents,0):0;
    const pend=s?(s.payments||[]).filter(p=>p.status==='pending'):[];
    return <article className={`table-card ${s?'open':'closed'}`} key={t.id}>
     <div className="table-top">
      <div><span className="table-label">Mesa</span><strong className="table-number">{t.number}</strong></div>
      <span className={`chip ${s?'chip-open':'chip-closed'}`}>{s?'Abierta':'Cerrada'}</span>
     </div>
     {s
      ?<div className="table-balance">Saldo pendiente<b>{money(total-paid)}</b></div>
      :<p className="mu" style={{margin:0}}>Lista para abrir.</p>}
     {s&&(s.call_at||s.bill_at)&&<div className="attention">
      {s.call_at&&<button onClick={()=>call('clear_call',{p_session:s.id,p_kind:'waiter'})}>🔔 Llama al mozo · Atendido</button>}
      {s.bill_at&&<button onClick={()=>call('clear_call',{p_session:s.id,p_kind:'bill'})}>🧾 Pide la cuenta · Atendido</button>}
     </div>}
     {pend.length>0&&<div className="pending">
      {pend.map(p=><div className="pending-row" key={p.id}>
       <span>{PL[p.method]||p.method} · <b>{money(p.amount_cents)}</b>{p.provider==='mercadopago'&&<span className="chip" style={{marginLeft:6}}>online</span>}</span>
       <span className="pending-actions">
        {p.method==='mp'
         ? canCash?<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar manual</button>:<span className="mu">Esperando MP…</span>
         : canCash?<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar</button>:<span className="mu">Pedile a caja</span>}
        {canCash&&<button className="danger" onClick={()=>call('void_payment',{p_payment:p.id})}>Anular</button>}
       </span>
      </div>)}
     </div>}
     <div className="table-actions">
      {!s&&<button className="pri" onClick={()=>call('open_table',{p_table:t.id})}>Abrir mesa</button>}
      {s&&<button onClick={()=>confirm('¿Cerrar la mesa?')&&call('close_session',{p_session:s.id})}>Cerrar mesa</button>}
      <button className="ghost" onClick={()=>setQr(t.id)}>QR</button>
     </div>
    </article>})}
  </div>
  {qr&&loc&&(()=>{
   const t=tbs.find(x=>x.id===qr);if(!t)return null;
   const url=tableUrl(loc.slug,t.number);
   return <div className="qr-modal" role="dialog" aria-modal="true" aria-label={`QR de la mesa ${t.number}`} onClick={e=>{if(e.target===e.currentTarget)setQr(null)}}>
    <div className="qr-box">
     <span className="overline">Mesa {t.number}</span>
     <h2 style={{margin:'2px 0 12px'}}>QR de la mesa</h2>
     <div id={`qr-${t.id}`}><QRCodeSVG value={url} size={200}/></div>
     <div className="qr-url">{url}</div>
     {isLocalUrl(url)&&<p className="qr-hint">Para escanear desde el celular, abrí el panel desde la IP de esta computadora en la red Wi-Fi (por ejemplo <b>http://192.168.x.x:5173/staff</b>).</p>}
     <div className="qr-actions">
      <button className="pri" onClick={()=>printQr({svg:document.getElementById(`qr-${t.id}`)?.innerHTML||'',url,table:t.number,localName:loc.name})}>Imprimir QR</button>
      <button className="ghost" onClick={()=>setQr(null)}>Cerrar</button>
     </div>
    </div>
   </div>;
  })()}
 </div>;
}
