import {useEffect,useState,useCallback} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {sb} from './supabase.js';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const PL={qr:'QR',card:'Tarjeta',cash:'Efectivo'};

export default function Tables({local}){
 const [tbs,setTbs]=useState([]),[ses,setSes]=useState([]),[loc,setLoc]=useState(null),[qr,setQr]=useState(null),[err,setErr]=useState('');
 const load=useCallback(async()=>{
  const [a,b,c]=await Promise.all([
   sb.from('tables').select('id,number').eq('local_id',local).order('number'),
   sb.from('table_sessions').select('id,table_id,orders(total_cents,status),payments(id,method,amount_cents,status)').eq('local_id',local).eq('status','open'),
   sb.from('locals').select('slug,name').eq('id',local).single()]);
  setTbs(a.data||[]);setSes(b.data||[]);setLoc(c.data)},[local]);
 useEffect(()=>{
  load();const ch=sb.channel('t-'+local);
  ['orders','payments','table_sessions'].forEach(t=>ch.on('postgres_changes',{event:'*',schema:'public',table:t,filter:`local_id=eq.${local}`},load));
  ch.subscribe();const p=setInterval(load,30000);
  return()=>{sb.removeChannel(ch);clearInterval(p)}},[local,load]);
 const call=async(fn,args)=>{const {error}=await sb.rpc(fn,args);setErr(error?error.message:'');load()};
 return <>
  {err&&<p className="err">{err}</p>}
  {tbs.map(t=>{const s=ses.find(x=>x.table_id===t.id);
   const total=s?(s.orders||[]).filter(o=>o.status!=='cancelled').reduce((a,o)=>a+o.total_cents,0):0;
   const paid=s?(s.payments||[]).filter(p=>p.status==='paid').reduce((a,p)=>a+p.amount_cents,0):0;
   const pend=s?(s.payments||[]).filter(p=>p.status==='pending'):[];
   return <div className="card" key={t.id}>
    <div className="row"><b>Mesa {t.number}</b><span className="chip">{s?`Abierta · saldo ${money(total-paid)}`:'Cerrada'}</span></div>
    <div className="row" style={{marginTop:8,flexWrap:'wrap',justifyContent:'flex-start'}}>
     {!s&&<button className="pri" onClick={()=>call('open_table',{p_table:t.id})}>Abrir mesa</button>}
     {pend.map(p=><button key={p.id} className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar cobro {PL[p.method]} · {money(p.amount_cents)}</button>)}
     {s&&<button onClick={()=>confirm('¿Cerrar la mesa?')&&call('close_session',{p_session:s.id})}>Cerrar mesa</button>}
     <button onClick={()=>setQr(qr===t.id?null:t.id)}>QR</button></div>
    {qr===t.id&&loc&&<div style={{background:'#fff',padding:10,display:'inline-block',marginTop:10,borderRadius:10}}>
     <QRCodeSVG value={`${location.origin}/m/${loc.slug}/${t.number}`} size={160}/>
     <div className="mu" style={{color:'#444'}}>{`${location.origin}/m/${loc.slug}/${t.number}`}</div></div>}
   </div>})}</>;
}
