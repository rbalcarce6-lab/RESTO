import {useEffect,useState,useCallback} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {sb} from './supabase.js';
import {printQr} from './print.js';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};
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
   sb.from('table_sessions').select('id,table_id,call_at,bill_at,orders(total_cents,status),payments(id,method,provider,amount_cents,status)').eq('local_id',local).eq('status','open'),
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
 return <>
  <div className="row" style={{marginBottom:8}}><span className="mu">Se actualiza automáticamente</span><button onClick={load}>Actualizar</button></div>
  {err&&<p className="err">{err}</p>}
  {ses.some(x=>x.call_at||x.bill_at)&&<div className="warn">🔔 Mesas que piden atención: {ses.filter(x=>x.call_at||x.bill_at).map(x=>tbs.find(t=>t.id===x.table_id)?.number).join(', ')}</div>}
  {tbs.map(t=>{const s=ses.find(x=>x.table_id===t.id),canCash=role==='owner'||role==='cashier';
   const total=s?(s.orders||[]).filter(o=>o.status!=='cancelled').reduce((a,o)=>a+o.total_cents,0):0;
   const paid=s?(s.payments||[]).filter(p=>p.status==='paid').reduce((a,p)=>a+p.amount_cents,0):0;
   const pend=s?(s.payments||[]).filter(p=>p.status==='pending'):[];
   return <div className="card" key={t.id}>
    <div className="row"><b>Mesa {t.number}</b><span className="chip">{s?`Abierta · saldo ${money(total-paid)}`:'Cerrada'}</span></div>
    {s&&(s.call_at||s.bill_at)&&<div className="row" style={{marginTop:8,flexWrap:'wrap',justifyContent:'flex-start'}}>
     {s.call_at&&<button style={{background:'#fef3c7',color:'#92400e',border:0}} onClick={()=>call('clear_call',{p_session:s.id,p_kind:'waiter'})}>🔔 Llama al mozo · Atendido</button>}
     {s.bill_at&&<button style={{background:'#fef3c7',color:'#92400e',border:0}} onClick={()=>call('clear_call',{p_session:s.id,p_kind:'bill'})}>🧾 Pide la cuenta · Atendido</button>}</div>}
    {pend.length>0&&<div style={{display:'grid',gap:6,marginTop:8}}>
     {pend.map(p=><div key={p.id} className="row" style={{background:'var(--bg)',border:'1px solid var(--bd)',borderRadius:10,padding:8}}>
      <span>{PL[p.method]||p.method} · <b>{money(p.amount_cents)}</b>{p.provider==='mercadopago'&&<span className="chip" style={{marginLeft:6}}>online</span>}</span>
      <span style={{display:'flex',gap:6,flexWrap:'wrap'}}>
       {p.method==='mp'
        ? canCash?<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar manual</button>:<span className="mu">Esperando MP…</span>
        : canCash?<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar</button>:<span className="mu">Pedile a caja</span>}
       {canCash&&<button onClick={()=>call('void_payment',{p_payment:p.id})}>Anular</button>}
      </span></div>)}
    </div>}
    <div className="row" style={{marginTop:8,flexWrap:'wrap',justifyContent:'flex-start'}}>
     {!s&&<button className="pri" onClick={()=>call('open_table',{p_table:t.id})}>Abrir mesa</button>}
     {s&&<button onClick={()=>confirm('¿Cerrar la mesa?')&&call('close_session',{p_session:s.id})}>Cerrar mesa</button>}
     <button onClick={()=>setQr(qr===t.id?null:t.id)}>QR</button></div>
    {qr===t.id&&loc&&<div style={{background:'#fff',padding:10,display:'inline-block',marginTop:10,borderRadius:10}}>
     <div id={`qr-${t.id}`}><QRCodeSVG value={`${location.origin}/m/${loc.slug}/${t.number}`} size={160}/></div>
     <div className="mu" style={{color:'#444'}}>{`${location.origin}/m/${loc.slug}/${t.number}`}</div>
     <button style={{marginTop:8}} onClick={()=>printQr({svg:document.getElementById(`qr-${t.id}`)?.innerHTML||'',url:`${location.origin}/m/${loc.slug}/${t.number}`,table:t.number,localName:loc.name})}>Imprimir QR</button></div>}
   </div>})}</>;
}
