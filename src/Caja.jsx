import {useEffect,useState,useCallback} from 'react';
import {sb} from './supabase.js';
import {useConfirm,Confirm} from './Confirm.jsx';
import {printCashClose,printSalesReport} from './print.js';
import {CustomSelect,DatePicker} from './Pickers.jsx';

const money=c=>{const n=Number(c||0);const sign=n<0?'-':'';return `${sign}$ ${(Math.abs(n)/100).toLocaleString('es-AR',{minimumFractionDigits:0,maximumFractionDigits:2})}`};
const signedMoney=c=>{const n=Number(c||0);return n>0?`+${money(n)}`:money(n)};
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};
const KIND={expense:'Gasto',withdrawal:'Retiro',deposit:'Aporte'};
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',chef:'Jefe de cocina',waiter:'Mozo'};
const ERR={
 no_autorizado:'No tenés permiso para usar la caja.',
 caja_ya_abierta:'Ya hay una caja abierta en este local.',
 caja_no_abierta:'La caja ya está cerrada.',
 caja_inexistente:'La caja no existe o fue eliminada.',
 caja_cerrada:'La caja está cerrada.',
 monto_invalido:'El monto no es válido.',
 tipo_invalido:'El tipo de movimiento no es válido.',
 descripcion_invalida:'Escribí una descripción de al menos 2 caracteres.',
 movimiento_inexistente:'Ese movimiento ya no existe.',
 movimiento_anulado:'Ese movimiento ya estaba anulado.',
 rango_invalido:'El rango de fechas no es válido (máximo 1 año).',
 local_inexistente:'El local no existe.'
};
const msg=e=>ERR[e?.message]||e?.message||'No se pudo completar la operación.';

function parseMoney(v){
 const s=String(v??'').trim().replace(/[\s$]/g,'');
 if(!s)return null;
 let t=s;
 if(t.includes(',')&&t.includes('.'))t=t.replace(/\./g,'').replace(',','.');
 else if(t.includes(','))t=t.replace(',','.');
 else if(/^\d{1,3}(\.\d{3})+$/.test(t))t=t.replace(/\./g,'');
 else if((t.match(/\./g)||[]).length>1)return null;
 if(!/^\d+(\.\d{1,2})?$/.test(t))return null;
 const n=Number(t);
 if(!Number.isFinite(n)||n<0)return null;
 return Math.round(n*100);
}

const tzToday=tz=>{try{return new Intl.DateTimeFormat('en-CA',{timeZone:tz||'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}catch{return new Date().toISOString().slice(0,10)}};
const addDays=(s,n)=>{const d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const fmtDay=s=>s?String(s).split('-').reverse().join('/'):'';
const fmtDT=(iso,tz)=>{if(!iso)return '—';const d=new Date(iso);if(isNaN(d))return '—';try{return new Intl.DateTimeFormat('es-AR',{timeZone:tz||'America/Argentina/Buenos_Aires',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d)}catch{return d.toLocaleString('es-AR')}};
const fmtT=(iso,tz)=>{if(!iso)return '—';const d=new Date(iso);if(isNaN(d))return '—';try{return new Intl.DateTimeFormat('es-AR',{timeZone:tz||'America/Argentina/Buenos_Aires',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d)}catch{return d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})}};
const shortId=id=>String(id||'').slice(0,8).toUpperCase();

const csvCell=v=>{const s=String(v??'');return /[";\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
const csvMoney=c=>(Number(c||0)/100).toFixed(2).replace('.',',');
const downloadCsv=(filename,rows)=>{
 const content='\uFEFF'+rows.map(r=>r.map(csvCell).join(';')).join('\r\n');
 const blob=new Blob([content],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1500);
};

function Tbl({head,rows,empty='Sin datos'}){
 return <div className="cash-tbl-wrap"><table className="cash-tbl">
  <thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead>
  <tbody>{rows.length?rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>):<tr><td colSpan={head.length} className="mu">{empty}</td></tr>}</tbody>
 </table></div>;
}

export default function Caja({local,role,localName}){
 const cf=useConfirm();
 const [ov,setOv]=useState(null),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [openF,setOpenF]=useState({amount:'',note:''});
 const [movF,setMovF]=useState({kind:'expense',amount:'',description:''});
 const [closeF,setCloseF]=useState({counted:'',note:''});
 const [last,setLast]=useState(null);
 const [hist,setHist]=useState(null);
 const [detail,setDetail]=useState(null);
 const [range,setRange]=useState({from:'',to:''});
 const [report,setReport]=useState(null),[repErr,setRepErr]=useState(''),[repBusy,setRepBusy]=useState(false);

 const tz=ov?.timezone||'America/Argentina/Buenos_Aires';

 const load=useCallback(async()=>{
  const {data,error}=await sb.rpc('cash_overview',{p_local:local});
  if(error){setErr(msg(error));return}
  setOv(data);
 },[local]);

 const runReport=useCallback(async rng=>{
  if(!rng?.from||!rng?.to)return;
  if(rng.from>rng.to){setRepErr('La fecha "desde" no puede ser posterior a "hasta".');setReport(null);return}
  setRepBusy(true);setRepErr('');
  const {data,error}=await sb.rpc('sales_report',{p_local:local,p_from:rng.from,p_to:rng.to});
  setRepBusy(false);
  if(error){setRepErr(msg(error));setReport(null);return}
  setReport(data);
 },[local]);

 useEffect(()=>{
  setOv(null);setHist(null);setLast(null);setDetail(null);setReport(null);setRange({from:'',to:''});setErr('');setNotice('');
  load();
  const ch=sb.channel('caja-'+local);
  ['cash_sessions','cash_movements','payments','table_sessions','orders'].forEach(t=>{
   ch.on('postgres_changes',{event:'*',schema:'public',table:t,filter:`local_id=eq.${local}`},()=>load());
  });
  ch.subscribe();
  const p=setInterval(load,30000);
  return()=>{sb.removeChannel(ch);clearInterval(p)};
 },[local,load]);

 useEffect(()=>{
  if(ov&&!range.from){const d=tzToday(ov.timezone);setRange({from:d,to:d})}
 },[ov,range.from]);

 useEffect(()=>{
  if(range.from&&range.to)runReport(range);
 },[range,runReport]);

 const refreshAll=async()=>{setErr('');setNotice('');await load();if(range.from&&range.to)await runReport(range)};

 const openCash=async()=>{
  setErr('');setNotice('');
  const cents=parseMoney(openF.amount);
  if(cents===null)return setErr('Ingresá un fondo inicial válido (podés poner 0).');
  const ok=await cf.ask({eyebrow:'Caja',title:'¿Abrir la caja?',message:`Fondo inicial: ${money(cents)}. Se abren todas las mesas del salón y el QR queda habilitado para pedir.`,confirmLabel:'Abrir caja',tone:'accent'});
  if(!ok)return;
  setBusy(true);
  const {data,error}=await sb.rpc('open_cash_session',{p_local:local,p_opening_cents:cents,p_note:openF.note.trim()});
  setBusy(false);
  if(error)return setErr(msg(error));
  setOpenF({amount:'',note:''});setCloseF({counted:'',note:''});setLast(null);
  setNotice(`Caja abierta. Mesas abiertas: ${data?.tables_open??0}${data?.tables_opened?` (${data.tables_opened} nuevas)`:''}.`);
  await load();
 };

 const addMov=async()=>{
  if(!ov?.open)return;
  setErr('');setNotice('');
  const cents=parseMoney(movF.amount);
  if(cents===null||cents<=0)return setErr('Ingresá un monto mayor a 0.');
  if(movF.description.trim().length<2)return setErr('Escribí una descripción del movimiento.');
  setBusy(true);
  const {error}=await sb.rpc('add_cash_movement',{p_cash_session:ov.open.id,p_kind:movF.kind,p_amount_cents:cents,p_description:movF.description.trim()});
  setBusy(false);
  if(error)return setErr(msg(error));
  setMovF({kind:movF.kind,amount:'',description:''});
  setNotice(`${KIND[movF.kind]} registrado.`);
  await load();
 };

 const voidMov=async m=>{
  setErr('');setNotice('');
  const ok=await cf.ask({eyebrow:'Caja',title:'¿Anular este movimiento?',message:`${KIND[m.kind]||m.kind} · ${m.description} · ${money(m.amount_cents)}. Queda registrado como anulado y no afecta el arqueo.`,confirmLabel:'Anular movimiento',tone:'danger'});
  if(!ok)return;
  setBusy(true);
  const {error}=await sb.rpc('void_cash_movement',{p_movement:m.id});
  setBusy(false);
  if(error)return setErr(msg(error));
  setNotice('Movimiento anulado.');
  await load();
 };

 const closeCash=async()=>{
  if(!ov?.open)return;
  setErr('');setNotice('');
  if((ov.open.blockers||[]).length>0)return setErr('No se puede cerrar: hay mesas con saldo pendiente o pedidos activos.');
  const counted=parseMoney(closeF.counted);
  if(counted===null)return setErr('Ingresá el efectivo contado (podés poner 0).');
  const expected=Number(ov.open.expected_cents)||0;
  const diff=counted-expected;
  const diffText=diff===0?'Sin diferencia':diff>0?`Sobrante ${money(diff)}`:`Faltante ${money(-diff)}`;
  const ok=await cf.ask({eyebrow:'Caja',title:'¿Cerrar la caja?',message:`Esperado: ${money(expected)} · Contado: ${money(counted)} · ${diffText}. Se van a cerrar todas las mesas del salón.`,confirmLabel:'Cerrar caja',tone:'danger'});
  if(!ok)return;
  setBusy(true);
  const {data,error}=await sb.rpc('close_cash_session',{p_cash_session:ov.open.id,p_counted_cents:counted,p_note:closeF.note.trim()});
  setBusy(false);
  if(error)return setErr(msg(error));
  if(data?.ok===false){
   const bl=(data.blockers||[]).map(b=>`Mesa ${b.table_number}${b.debt_cents>0?` (debe ${money(b.debt_cents)})`:''}${b.active_orders>0?` (${b.active_orders} pedido${b.active_orders>1?'s':''} activo${b.active_orders>1?'s':''})`:''}`).join(', ');
   setErr(`No se puede cerrar la caja: ${bl||'hay mesas pendientes'}.`);
   await load();return;
  }
  setLast(data);setCloseF({counted:'',note:''});
  setNotice('Caja cerrada. Ya podés imprimir el ticket de cierre.');
  await load();
 };

 const openDetail=async id=>{
  setErr('');
  const {data,error}=await sb.rpc('cash_session_detail',{p_cash_session:id});
  if(error)return setErr(msg(error));
  setDetail(data);
 };

 const reprint=async id=>{
  setErr('');
  const {data,error}=await sb.rpc('cash_session_detail',{p_cash_session:id});
  if(error)return setErr(msg(error));
  printCashClose({session:data,localName,timeZone:tz});
 };

 const loadHistory=async()=>{
  setErr('');
  const {data,error}=await sb.rpc('cash_sessions_history',{p_local:local,p_limit:50});
  if(error)return setErr(msg(error));
  setHist(data||[]);
 };

 const setPreset=p=>{
  const today=tzToday(tz);
  if(p==='today')setRange({from:today,to:today});
  else if(p==='yesterday'){const y=addDays(today,-1);setRange({from:y,to:y})}
  else if(p==='week')setRange({from:addDays(today,-6),to:today});
  else if(p==='month')setRange({from:today.slice(0,8)+'01',to:today});
 };

 const exportItems=()=>{
  if(!report)return;
  const rows=[
   ['Plato','Categoría','Cantidad','Total (ARS)','Precio promedio (ARS)','Pedidos'],
   ...(report.items||[]).map(i=>[i.name,i.category||'Sin categoría',i.qty,csvMoney(i.total_cents),csvMoney(i.avg_unit_cents),i.orders]),
   ['TOTAL','',report.items_count,csvMoney(report.sold_cents),'','']
  ];
  downloadCsv(`platos-vendidos_${report.from}_a_${report.to}.csv`,rows);
 };
 const exportDays=()=>{
  if(!report)return;
  const rows=[
   ['Fecha','Pedidos','Vendido (ARS)','Cobrado (ARS)'],
   ...(report.by_day||[]).map(d=>[fmtDay(d.date),d.orders,csvMoney(d.sold_cents),csvMoney(d.collected_cents)])
  ];
  downloadCsv(`ventas-por-dia_${report.from}_a_${report.to}.csv`,rows);
 };
 const exportMethods=()=>{
  if(!report)return;
  const rows=[
   ['Medio de pago','Cobros','Total (ARS)'],
   ...(report.by_method||[]).map(m=>[PL[m.method]||m.method,m.count,csvMoney(m.total_cents)])
  ];
  downloadCsv(`medios-de-pago_${report.from}_a_${report.to}.csv`,rows);
 };

 const open=ov?.open;
 const blockers=open?.blockers||[];
 const movements=open?.movements||[];
 const sessions=hist||ov?.recent||[];
 const countedPreview=parseMoney(closeF.counted);
 const previewDiff=open&&countedPreview!==null?countedPreview-Number(open.expected_cents||0):null;

 return <div className="cash-page">
  <div className="page-head">
   <div>
    <span className="overline">Contable</span>
    <h1>Caja y reportes</h1>
    <p>Turno, arqueo, platos vendidos y exportación · {ROLES[role]||role}</p>
   </div>
   <div className="page-tools"><button onClick={refreshAll}>Actualizar</button></div>
  </div>
  {err&&<p className="err">{err}</p>}
  {notice&&<p className="ok-msg">{notice}</p>}
  {!ov&&<p className="mu">Cargando caja…</p>}

  {ov&&!open&&<div className="cash-stack">
   <div className="card cash-open-card">
    <div className="cash-head">
     <div><span className="overline">Turno</span><h2>Caja cerrada</h2></div>
     <span className="chip chip-closed">Cerrada</span>
    </div>
    <p className="mu" style={{marginTop:0}}>{ov.uses_cash
     ?'No hay una caja abierta. Al abrirla se habilitan todas las mesas del salón y los cobros en efectivo.'
     :'La caja todavía no está activada en este local. Al abrirla por primera vez se habilitan el control de mesas, los cobros en efectivo y los reportes.'}</p>
    <div className="cash-form-grid">
     <label className="field"><span>Fondo inicial (ARS)</span>
      <input inputMode="decimal" placeholder="0" value={openF.amount} onChange={e=>setOpenF({...openF,amount:e.target.value})}/>
     </label>
     <label className="field"><span>Nota (opcional)</span>
      <input placeholder="Ej: turno noche" value={openF.note} onChange={e=>setOpenF({...openF,note:e.target.value})}/>
     </label>
    </div>
    <div className="cash-actions">
     <button className="pri" disabled={busy} onClick={openCash}>Abrir caja</button>
    </div>
    <p className="cash-hint">Al abrir la caja se abren todas las mesas de una vez. Mientras esté abierta, el QR puede abrir o reabrir mesas automáticamente. El efectivo solo se puede cobrar con la caja abierta. Al cerrar, se cierran todas las mesas del salón.</p>
   </div>
   {last&&<div className="card cash-last">
    <div className="cash-head">
     <div><span className="overline">Último cierre</span><h3 style={{margin:0}}>{fmtDT(last.closed_at,tz)}</h3></div>
     <span className="chip chip-open">Cerrada</span>
    </div>
    <div className="cash-kpis">
     <div className="cash-kpi"><span>Esperado</span><b>{money(last.expected_cents)}</b></div>
     <div className="cash-kpi"><span>Contado</span><b>{money(last.counted_cents)}</b></div>
     <div className="cash-kpi"><span>{Number(last.difference_cents)===0?'Sin diferencia':Number(last.difference_cents)>0?'Sobrante':'Faltante'}</span><b className={Number(last.difference_cents)===0?'':'cash-diff-bad'}>{signedMoney(last.difference_cents)}</b></div>
     <div className="cash-kpi"><span>Mesas cerradas</span><b>{last.tables_closed??'—'}</b></div>
    </div>
    <div className="cash-actions">
     <button className="pri" onClick={()=>printCashClose({session:last,localName,timeZone:tz})}>Imprimir ticket de cierre</button>
    </div>
   </div>}
  </div>}

  {ov&&open&&<div className="cash-stack">
   <div className="card cash-open-card">
    <div className="cash-head">
     <div><span className="overline">Turno en curso</span><h2>Caja abierta</h2></div>
     <span className="chip chip-open">Abierta</span>
    </div>
    <p className="mu" style={{marginTop:0}}>Desde {fmtDT(open.opened_at,tz)} · {open.tables_open??0} mesas abiertas{open.note?` · ${open.note}`:''}</p>
    <div className="cash-kpis">
     <div className="cash-kpi"><span>Fondo inicial</span><b>{money(open.opening_cents)}</b></div>
     <div className="cash-kpi"><span>Ventas en efectivo</span><b>{money(open.cash_sales_cents)}</b></div>
     <div className="cash-kpi"><span>Aportes</span><b>{money(open.deposits_cents)}</b></div>
     <div className="cash-kpi"><span>Gastos</span><b>{money(-Number(open.expenses_cents||0))}</b></div>
     <div className="cash-kpi"><span>Retiros</span><b>{money(-Number(open.withdrawals_cents||0))}</b></div>
     <div className="cash-kpi highlight"><span>Efectivo esperado</span><b>{money(open.expected_cents)}</b></div>
    </div>
    <div className="cash-methods">
     <span className="cash-methods-title">Cobros del turno</span>
     {(open.methods||[]).length
      ? (open.methods||[]).map(m=><span className="cash-method" key={m.method}>{PL[m.method]||m.method} · <b>{money(m.total_cents)}</b> <small>({m.count})</small></span>)
      : <span className="mu">Sin cobros todavía.</span>}
    </div>
    {blockers.length>0
     ? <div className="warn" style={{marginBottom:0}}>No se puede cerrar la caja todavía: {blockers.map(b=>`Mesa ${b.table_number}${b.debt_cents>0?` (debe ${money(b.debt_cents)})`:''}${b.active_orders>0?` (${b.active_orders} pedido${b.active_orders>1?'s':''} activo${b.active_orders>1?'s':''})`:''}`).join(' · ')}.</div>
     : <p className="mu" style={{marginBottom:0}}>Sin mesas con saldo ni pedidos activos: la caja se puede cerrar.</p>}
   </div>

   <div className="card">
    <div className="row" style={{alignItems:'flex-start'}}>
     <div><h3 style={{margin:0}}>Movimientos</h3><span className="mu">Gastos, retiros y aportes de efectivo</span></div>
    </div>
    <div className="cash-mov-form">
     <div className="field"><span>Tipo</span>
      <CustomSelect value={movF.kind} onChange={v=>setMovF(f=>({...f,kind:v}))} ariaLabel="Tipo de movimiento" options={[
       {value:'expense',label:'Gasto'},
       {value:'withdrawal',label:'Retiro'},
       {value:'deposit',label:'Aporte'}
      ]}/>
     </div>
     <label className="field"><span>Monto (ARS)</span>
      <input inputMode="decimal" placeholder="0" value={movF.amount} onChange={e=>setMovF({...movF,amount:e.target.value})}/>
     </label>
     <label className="field cash-mov-desc"><span>Descripción</span>
      <input placeholder="Ej: hielo, cambio, retiro a caja fuerte" value={movF.description} onChange={e=>setMovF({...movF,description:e.target.value})}/>
     </label>
     <button className="pri" disabled={busy} onClick={addMov}>Agregar</button>
    </div>
    <div className="cash-mov-list">
     {movements.length?movements.map(m=><div className={`cash-mov-row${m.voided_at?' voided':''}`} key={m.id}>
      <div className="cash-mov-main">
       <span className={`cash-kind ${m.kind}`}>{KIND[m.kind]||m.kind}</span>
       <span className="cash-mov-desc-tx">{m.description}</span>
       {m.voided_at&&<span className="chip chip-closed">Anulado</span>}
      </div>
      <div className="cash-mov-side">
       <b>{signedMoney(m.kind==='deposit'?m.amount_cents:-m.amount_cents)}</b>
       <span className="mu">{fmtT(m.created_at,tz)}</span>
       {!m.voided_at&&<button className="danger cash-mini" disabled={busy} onClick={()=>voidMov(m)}>Anular</button>}
      </div>
     </div>):<p className="mu" style={{margin:'8px 0 0'}}>Sin movimientos en este turno.</p>}
    </div>
   </div>

   <div className="card cash-close-card">
    <span className="overline">Arqueo</span>
    <h3 style={{margin:'0 0 4px'}}>Cerrar caja</h3>
    <p className="mu" style={{marginTop:0}}>Contá el efectivo físico de la caja e ingresá el total. Se cierran todas las mesas del salón; si hay deudas o pedidos activos, el cierre se bloquea.</p>
    <div className="cash-form-grid">
     <label className="field"><span>Efectivo contado (ARS)</span>
      <input inputMode="decimal" placeholder="0" value={closeF.counted} onChange={e=>setCloseF({...closeF,counted:e.target.value})}/>
     </label>
     <label className="field"><span>Nota de cierre (opcional)</span>
      <input placeholder="Ej: sin novedades" value={closeF.note} onChange={e=>setCloseF({...closeF,note:e.target.value})}/>
     </label>
    </div>
    {previewDiff!==null&&<div className={`cash-diff ${previewDiff===0?'ok':previewDiff>0?'over':'short'}`}>
     Esperado {money(open.expected_cents)} · Contado {money(countedPreview)} · {previewDiff===0?'Sin diferencia':previewDiff>0?`Sobrante ${money(previewDiff)}`:`Faltante ${money(-previewDiff)}`}
    </div>}
    <div className="cash-actions">
     <button className="pri" disabled={busy||blockers.length>0} title={blockers.length>0?'Resolvé las mesas pendientes antes de cerrar':undefined} onClick={closeCash}>Cerrar caja y mesas</button>
    </div>
   </div>
  </div>}

  {ov&&<>
   <h2>Reportes</h2>
   <div className="card cash-report-card">
    <div className="cash-report-tools">
     <div className="cash-presets">
      <button type="button" className="ghost" onClick={()=>setPreset('today')}>Hoy</button>
      <button type="button" className="ghost" onClick={()=>setPreset('yesterday')}>Ayer</button>
      <button type="button" className="ghost" onClick={()=>setPreset('week')}>Últimos 7 días</button>
      <button type="button" className="ghost" onClick={()=>setPreset('month')}>Este mes</button>
     </div>
     <div className="cash-range">
      <div className="field"><span>Desde</span><DatePicker value={range.from} onChange={v=>setRange(r=>({...r,from:v}))} today={tzToday(tz)} ariaLabel="Fecha desde" /></div>
      <div className="field"><span>Hasta</span><DatePicker value={range.to} onChange={v=>setRange(r=>({...r,to:v}))} today={tzToday(tz)} ariaLabel="Fecha hasta" align="end" /></div>
      <button className="pri" disabled={repBusy} onClick={()=>runReport(range)}>{repBusy?'Generando…':'Generar reporte'}</button>
     </div>
    </div>
    {repErr&&<p className="err">{repErr}</p>}
    {report&&<>
     <div className="cash-export">
      <span className="mu">Exportar:</span>
      <button onClick={exportItems}>Platos vendidos CSV</button>
      <button onClick={exportDays}>Ventas por día CSV</button>
      <button onClick={exportMethods}>Medios de pago CSV</button>
      <button className="ghost" onClick={()=>printSalesReport({report,localName,timeZone:tz,from:report.from,to:report.to})}>Imprimir resumen</button>
     </div>
     <div className="cash-kpis">
      <div className="cash-kpi"><span>Vendido</span><b>{money(report.sold_cents)}</b><small>{report.orders_count} pedidos</small></div>
      <div className="cash-kpi"><span>Cobrado</span><b>{money(report.collected_cents)}</b><small>pagos confirmados</small></div>
      <div className="cash-kpi"><span>Ticket promedio</span><b>{money(report.avg_ticket_cents)}</b><small>sin cancelados</small></div>
      <div className="cash-kpi"><span>Platos vendidos</span><b>{report.items_count}</b><small>unidades</small></div>
     </div>
     <div className="cash-rep-meta">
      <span>Rango: {fmtDay(report.from)} al {fmtDay(report.to)}</span>
      <span>Cancelados: {report.cancelled_orders} ({money(report.cancelled_cents)})</span>
      <span>Mesas abiertas con saldo: {report.open_tables} ({money(report.open_debt_cents)})</span>
      <span>Diferencia de caja: <b>{signedMoney(report.cash_difference_cents)}</b></span>
     </div>
     <div className="cash-rep-grid">
      <div><h3>Ventas por día</h3>
       <Tbl head={['Fecha','Pedidos','Vendido','Cobrado']} rows={(report.by_day||[]).map(d=>[fmtDay(d.date),d.orders,money(d.sold_cents),money(d.collected_cents)])}/>
      </div>
      <div><h3>Medios de pago</h3>
       <Tbl head={['Medio','Cobros','Total']} rows={(report.by_method||[]).map(m=>[PL[m.method]||m.method,m.count,money(m.total_cents)])} empty="Sin cobros en el rango."/>
      </div>
      <div><h3>Por categoría</h3>
       <Tbl head={['Categoría','Cant.','Total']} rows={(report.by_category||[]).map(c=>[c.category,c.qty,money(c.total_cents)])} empty="Sin ventas en el rango."/>
      </div>
      <div><h3>Por mesa</h3>
       <Tbl head={['Mesa','Pedidos','Vendido','Cobrado']} rows={(report.by_table||[]).map(x=>[`Mesa ${x.table_number}`,x.orders,money(x.sold_cents),money(x.collected_cents)])} empty="Sin movimientos por mesa."/>
      </div>
      <div><h3>Por hora</h3>
       <Tbl head={['Hora','Pedidos','Vendido']} rows={(report.by_hour||[]).map(x=>[`${String(x.hour).padStart(2,'0')}:00`,x.orders,money(x.sold_cents)])} empty="Sin ventas en el rango."/>
      </div>
      <div><h3>Cierres de caja del rango</h3>
       <Tbl head={['Cierre','Esperado','Contado','Diferencia']} rows={(report.cash_sessions||[]).map(c=>[fmtDT(c.closed_at,tz),money(c.expected_cents),money(c.counted_cents),signedMoney(c.difference_cents)])} empty="Sin cierres de caja en el rango."/>
      </div>
     </div>
     <h3 style={{marginTop:22}}>Platos vendidos</h3>
     <div className="cash-tbl-wrap"><table className="cash-tbl item-tbl">
      <thead><tr><th>Plato</th><th>Categoría</th><th className="num">Cant.</th><th className="num">Total</th><th className="num">Precio prom.</th><th className="num">Pedidos</th></tr></thead>
      <tbody>{(report.items||[]).length?(report.items||[]).map((i,idx)=><tr key={idx}>
       <td>{i.name}</td><td>{i.category||'Sin categoría'}</td><td className="num">{i.qty}</td><td className="num">{money(i.total_cents)}</td><td className="num">{money(i.avg_unit_cents)}</td><td className="num">{i.orders}</td>
      </tr>):<tr><td colSpan="6" className="mu">Sin ventas en el rango.</td></tr>}</tbody>
     </table></div>
    </>}
   </div>

   <h2>Cierres recientes</h2>
   <div className="card">
    {sessions.length?sessions.map(s=>{
     const diff=Number(s.difference_cents)||0;
     return <div className="cash-hist-row" key={s.id}>
      <div className="cash-hist-main">
       <b>{fmtDT(s.closed_at,tz)}</b>
       <span className="mu"> · Caja #{shortId(s.id)} · Apertura {fmtDT(s.opened_at,tz)}</span>
       <div className="mu cash-hist-sub">Esperado {money(s.expected_cents)} · Contado {money(s.counted_cents)} · <span className={diff===0?'':'cash-diff-bad'}>{diff===0?'Sin diferencia':signedMoney(diff)}</span> · Efectivo {money(s.cash_sales_cents)}</div>
      </div>
      <div className="cash-hist-actions">
       <button onClick={()=>openDetail(s.id)}>Ver detalle</button>
       <button className="ghost" onClick={()=>reprint(s.id)}>Imprimir</button>
      </div>
     </div>;
    }):<p className="mu" style={{margin:0}}>Todavía no hay cierres de caja.</p>}
    {!hist&&(ov.recent||[]).length>=12&&<div className="cash-actions"><button className="ghost" onClick={loadHistory}>Ver más cierres</button></div>}
   </div>
  </>}

  {detail&&<div className="qr-modal" role="dialog" aria-modal="true" aria-label="Detalle de cierre de caja" onClick={e=>{if(e.target===e.currentTarget)setDetail(null)}}>
   <div className="cash-detail-box">
    <div className="cash-head">
     <div><span className="overline">Cierre de caja</span><h2 style={{margin:0}}>{fmtDT(detail.closed_at,tz)}</h2><span className="mu">Caja #{shortId(detail.id)} · Apertura {fmtDT(detail.opened_at,tz)}</span></div>
     <button className="ing-x" onClick={()=>setDetail(null)} aria-label="Cerrar">✕</button>
    </div>
    <div className="cash-kpis">
     <div className="cash-kpi"><span>Fondo inicial</span><b>{money(detail.opening_cents)}</b></div>
     <div className="cash-kpi"><span>Ventas en efectivo</span><b>{money(detail.cash_sales_cents)}</b></div>
     <div className="cash-kpi"><span>Aportes</span><b>{money(detail.deposits_cents)}</b></div>
     <div className="cash-kpi"><span>Gastos</span><b>{money(-Number(detail.expenses_cents||0))}</b></div>
     <div className="cash-kpi"><span>Retiros</span><b>{money(-Number(detail.withdrawals_cents||0))}</b></div>
     <div className="cash-kpi highlight"><span>Esperado</span><b>{money(detail.expected_cents)}</b></div>
     <div className="cash-kpi"><span>Contado</span><b>{money(detail.counted_cents)}</b></div>
     <div className="cash-kpi"><span>{Number(detail.difference_cents)===0?'Sin diferencia':Number(detail.difference_cents)>0?'Sobrante':'Faltante'}</span><b className={Number(detail.difference_cents)===0?'':'cash-diff-bad'}>{signedMoney(detail.difference_cents)}</b></div>
    </div>
    <div className="cash-methods">
     <span className="cash-methods-title">Cobros por medio de pago</span>
     {(detail.methods||[]).length
      ? (detail.methods||[]).map(m=><span className="cash-method" key={m.method}>{PL[m.method]||m.method} · <b>{money(m.total_cents)}</b> <small>({m.count})</small></span>)
      : <span className="mu">Sin cobros.</span>}
    </div>
    {(detail.note||detail.closing_note)&&<p className="mu" style={{margin:'8px 0 0'}}>{detail.note&&<>Nota de apertura: {detail.note}. </>}{detail.closing_note&&<>Nota de cierre: {detail.closing_note}.</>}</p>}
    <h3>Pagos del turno</h3>
    <Tbl head={['Medio','Mesa','Estado','Monto']} rows={(detail.payments||[]).map(p=>[PL[p.method]||p.method,p.table_number?`Mesa ${p.table_number}`:'—',p.status==='paid'?'Pagado':p.status==='refunded'?'Devuelto':p.status,money(p.amount_cents)])} empty="Sin pagos en el turno."/>
    <h3>Movimientos</h3>
    {(detail.movements||[]).length?(detail.movements||[]).map(m=><div className={`cash-mov-row${m.voided_at?' voided':''}`} key={m.id}>
     <div className="cash-mov-main"><span className={`cash-kind ${m.kind}`}>{KIND[m.kind]||m.kind}</span><span className="cash-mov-desc-tx">{m.description}</span>{m.voided_at&&<span className="chip chip-closed">Anulado</span>}</div>
     <div className="cash-mov-side"><b>{signedMoney(m.kind==='deposit'?m.amount_cents:-m.amount_cents)}</b><span className="mu">{fmtT(m.created_at,tz)}</span></div>
    </div>):<p className="mu" style={{margin:'6px 0 0'}}>Sin movimientos.</p>}
    <div className="cash-actions">
     <button className="pri" onClick={()=>printCashClose({session:detail,localName,timeZone:tz})}>Imprimir ticket</button>
     <button className="ghost" onClick={()=>setDetail(null)}>Cerrar</button>
    </div>
   </div>
  </div>}

  <Confirm {...cf.dialog}/>
 </div>;
}
