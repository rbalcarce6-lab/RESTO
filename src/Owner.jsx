import {useEffect,useRef,useState,useCallback} from 'react';
import {sb} from './supabase.js';
import {photo} from './photo.js';
import {useConfirm,Confirm} from './Confirm.jsx';
import {CustomSelect} from './Pickers.jsx';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',chef:'Jefe de cocina',waiter:'Mozo'};
const FLOWS={
 simple:{label:'Simple',help:'Cocina prepara y marca “Listo”. El mozo puede confirmar la entrega desde Cocina o desde Mesas y caja.'},
 chef:{label:'Con jefe de cocina',help:'Los cocineros preparan; el jefe de cocina (o el dueño) aprueba “Listo”. El mozo confirma la entrega.'},
 strict:{label:'Estricto',help:'Caja o dueño aprueba cada pedido antes de que entre a cocina. Después el jefe de cocina aprueba “Listo” y el mozo confirma la entrega.'}
};
const FLOW_OPTS=Object.entries(FLOWS).map(([value,v])=>({value,label:v.label}));
const ROLE_OPTS=Object.entries(ROLES).map(([value,label])=>({value,label}));
const ERR={
 usuario_no_registrado:'Esa persona todavía no creó su cuenta en /staff (botón Crear cuenta).',
 no_podes_quitarte:'No podés quitarte a vos mismo.',
 ultimo_dueno:'El local debe tener al menos un dueño.',
 staff_inexistente:'Esa persona ya no pertenece al local.',
 rol_invalido:'Ese rol no es válido.',
 no_autorizado:'No tenés permiso para hacer esa acción.',
 local_inexistente:'El local no existe.',
 usuario_invalido:'El usuario debe tener entre 3 y 24 caracteres: minúsculas, números, puntos, guiones o guion bajo (sin espacios ni ñ).',
 usuario_en_uso:'Ese usuario ya está en uso. Probá con otro.',
 nombre_invalido:'Escribí el nombre de la persona.',
 clave_corta:'La contraseña debe tener al menos 6 caracteres.',
 clave_larga:'La contraseña es demasiado larga (máximo 72 caracteres).',
 cuenta_no_administrada:'Esa cuenta se creó con email; la persona puede cambiar su clave desde “Olvidé mi contraseña”.'
};
const uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,10);
const loadImg=file=>new Promise((res,rej)=>{
 const url=URL.createObjectURL(file),img=new Image();
 img.onload=()=>{URL.revokeObjectURL(url);res(img)};
 img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('imagen'))};
 img.src=url});
async function shrink(file,max=1000){   // achica la foto en el navegador antes de subirla
 const img=await loadImg(file),k=Math.min(1,max/Math.max(img.width,img.height));
 const c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
 c.getContext('2d').drawImage(img,0,0,c.width,c.height);
 return new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('imagen')),'image/jpeg',.82))}
const COLORS=['#1f2937','#1e3a5f','#14532d','#7f1d1d','#78350f','#0f4c5c','#3f3f46','#854d0e'];
const TR_LANGS=[['en','English'],['fr','Français'],['it','Italiano']];
const TR_LABEL=Object.fromEntries(TR_LANGS);
const ALL_CATS='__all__',NO_CAT='Sin categoría';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const searchText=i=>{
 const parts=[i.name,i.description,i.category,i.details,i.allergens,...(i.ingredients||[]).map(x=>x.name)];
 const tr=i.translations||{};
 for(const L of ['en','fr','it']){const d=tr[L];if(d){parts.push(d.name,d.description,d.details,d.allergens);if(d.ingredients)parts.push(...Object.values(d.ingredients))}}
 return norm(parts.filter(Boolean).join(' '));
};
const SEARCH_ICON=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>;
const num=s=>parseFloat(String(s).replace(',','.'));
const validTz=t=>{try{new Intl.DateTimeFormat('en',{timeZone:t});return true}catch{return false}};

const TAG_ICON=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"/><circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none"/></svg>;
const CHEV_ICON=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>;
let pickSeq=0;

function CategoryPicker({value='',options,onCommit}){
 const [text,setText]=useState(value),[open,setOpen]=useState(false),[typing,setTyping]=useState(false),[hi,setHi]=useState(-1);
 const wrap=useRef(null),uid=useRef('');
 if(!uid.current)uid.current='catpick-'+(++pickSeq);
 useEffect(()=>{setText(value)},[value]);
 const q=typing?text.trim():'',ql=q.toLocaleLowerCase('es');
 const matches=options.filter(o=>o.toLocaleLowerCase('es').includes(ql));
 const exact=options.some(o=>o.toLocaleLowerCase('es')===ql);
 const rows=[...matches.map(v=>({v,isNew:false})),...(q&&!exact?[{v:q,isNew:true}]:[])];
 const close=()=>{setOpen(false);setTyping(false);setHi(-1)};
 const commit=()=>{const v=text.trim();close();if(v!==value)onCommit(v);else setText(value)};
 const choose=v=>{setText(v);close();if(v!==value)onCommit(v)};
 useEffect(()=>{if(!open||hi<0)return;document.getElementById(uid.current+'-'+hi)?.scrollIntoView({block:'nearest'})},[hi,open]);
 const onKeyDown=e=>{
  if(e.key==='ArrowDown'){e.preventDefault();if(!open){setOpen(true);setHi(0)}else setHi(i=>rows.length?Math.min(rows.length-1,i+1):-1)}
  else if(e.key==='ArrowUp'){e.preventDefault();if(!open){setOpen(true);setHi(rows.length-1)}else setHi(i=>i<0?rows.length-1:Math.max(0,i-1))}
  else if(e.key==='Enter'){e.preventDefault();if(open&&hi>=0&&rows[hi])choose(rows[hi].v);else commit()}
  else if(e.key==='Escape'){if(open){e.preventDefault();close();setText(value)}}
  else if(e.key==='Tab'){close()}
 };
 return <div className={'cat-pick'+(open?' open':'')} ref={wrap}>
  <span className="cat-ic">{TAG_ICON}</span>
  <input role="combobox" aria-expanded={open} aria-controls={uid.current+'-list'} aria-autocomplete="list" aria-activedescendant={open&&hi>=0?uid.current+'-'+hi:undefined} autoComplete="off" spellCheck="false" value={text} placeholder="Elegí o escribí una categoría" onFocus={()=>{setOpen(true);setTyping(false);setHi(-1)}} onBlur={commit} onChange={e=>{setText(e.target.value);setOpen(true);setTyping(true);setHi(-1)}} onKeyDown={onKeyDown}/>
  <span className="cat-chev">{CHEV_ICON}</span>
  {open&&<div className="cat-menu" id={uid.current+'-list'} role="listbox">
   {rows.map((it,idx)=>{const selected=!it.isNew&&it.v===value;return <div key={(it.isNew?'new:':'opt:')+it.v} id={uid.current+'-'+idx} role="option" aria-selected={selected} className={'cat-opt'+(hi===idx?' hi':'')+(selected?' sel':'')+(it.isNew?' create':'')} onMouseDown={e=>e.preventDefault()} onMouseEnter={()=>setHi(idx)} onClick={()=>choose(it.v)}>
    {it.isNew?<><span className="cat-plus">+</span><span className="cat-create-tx">Usar «{it.v}»</span><span className="cat-new">Nueva</span></>:<><span>{it.v}</span>{selected&&<span className="cat-check">✓</span>}</>}
   </div>})}
   {!rows.length&&<div className="cat-empty">Todavía no hay categorías. Escribí una para crearla.</div>}
  </div>}
 </div>;
}

export default function Owner({local,me}){
 const cf=useConfirm();
 const [sales,setSales]=useState(null),[items,setItems]=useState([]),[staff,setStaff]=useState([]),[nt,setNt]=useState(0),[reviews,setReviews]=useState([]);
 const [brand,setBrand]=useState(null),[err,setErr]=useState(''),[rev,setRev]=useState(0),[nw,setNw]=useState({n:'',p:''});
 const [nwStaff,setNwStaff]=useState({n:'',u:'',p:'',r:'waiter'}),[mailStaff,setMailStaff]=useState({e:'',r:'waiter'}),[addByEmail,setAddByEmail]=useState(false);
 const [staffErr,setStaffErr]=useState(''),[staffOk,setStaffOk]=useState(''),[pwFor,setPwFor]=useState(null);
 const [ing,setIng]=useState(null),[ingErr,setIngErr]=useState('');
 const [pinF,setPinF]=useState({cur:'',nw:'',nw2:''}),[pinErr,setPinErr]=useState(''),[pinOk,setPinOk]=useState(''),[pinBusy,setPinBusy]=useState(false);
 const [trl,setTrl]=useState(null),[trErr,setTrErr]=useState(''),[trLang,setTrLang]=useState('en');
 const [catTr,setCatTr]=useState(null),[catErr,setCatErr]=useState('');
 const [menuQuery,setMenuQuery]=useState(''),[menuCat,setMenuCat]=useState(ALL_CATS),[menuFocus,setMenuFocus]=useState(false);
 const fail=e=>setErr(ERR[e.message]||e.message);
 const failStaff=e=>setStaffErr(ERR[e.message]||e.message);
 const load=useCallback(async()=>{
  const [a,b,c,d,f]=await Promise.all([
   sb.rpc('sales_today',{p_local:local}),
   sb.from('menu_items').select('*').eq('local_id',local).order('sort').order('name'),
   sb.rpc('list_staff',{p_local:local}),
   sb.from('tables').select('number').eq('local_id',local).order('number',{ascending:false}).limit(1),
   sb.from('reviews').select('id,rating,comment,table_number,created_at').eq('local_id',local).order('created_at',{ascending:false}).limit(100)]);
  if(a.error)fail(a.error);else setSales(a.data);
  if(b.error)fail(b.error);else{setItems(b.data);setRev(r=>r+1)}
  if(c.error)fail(c.error);else setStaff(c.data);
  if(f.error)fail(f.error);else setReviews(f.data||[]);
  setNt(d.data?.[0]?.number||0);
  const e=await sb.from('locals').select('*').eq('id',local).single();
  if(!e.error)setBrand(e.data)},[local]);
 useEffect(()=>{load()},[load]);
 useEffect(()=>{setMenuQuery('');setMenuCat(ALL_CATS);setMenuFocus(false);setStaffErr('');setStaffOk('');setPwFor(null);setAddByEmail(false)},[local]);

 const upd=async(id,patch)=>{
  const {error}=await sb.from('menu_items').update(patch).eq('id',id);
  if(error){fail(error);return false}setErr('');setItems(is=>is.map(x=>x.id===id?{...x,...patch}:x));return true};
 const add=async()=>{
  const c=Math.round(num(nw.p)*100);
  if(!nw.n.trim()||!(c>=0))return setErr('Escribe el nombre y un precio válido.');
  const {error}=await sb.from('menu_items').insert({local_id:local,name:nw.n.trim(),price_cents:c,sort:items.length+1});
  if(error)return fail(error);setNw({n:'',p:''});setErr('');setMenuCat(ALL_CATS);setMenuQuery('');load()};
 const del=async i=>{
  const ok=await cf.ask({eyebrow:'Menú',title:'¿Eliminar este plato?',message:`“${i.name}” se quita de la carta. Los pedidos anteriores no se borran.`,confirmLabel:'Eliminar plato'});
  if(!ok)return;
  if(i.image_path)sb.storage.from('menu-photos').remove([i.image_path]);
  const {error}=await sb.from('menu_items').delete().eq('id',i.id);
  if(error)fail(error);else load()};
 const setPhoto=async(i,file)=>{
  if(!file)return;
  if(!file.type.startsWith('image/'))return setErr('Elige una imagen (JPG, PNG o WebP).');
  try{
   const blob=await shrink(file),path=`${local}/${uid()}.jpg`;
   const {error}=await sb.storage.from('menu-photos').upload(path,blob,{contentType:'image/jpeg'});
   if(error)return fail(error);
   if(i.image_path)sb.storage.from('menu-photos').remove([i.image_path]);
   await upd(i.id,{image_path:path});
  }catch{setErr('No se pudo leer la imagen. Prueba con otra foto (JPG o PNG).')}};
 const rmPhoto=async i=>{if(i.image_path)sb.storage.from('menu-photos').remove([i.image_path]);await upd(i.id,{image_path:''})};
 const saveBrand=async patch=>{
  const {error}=await sb.from('locals').update(patch).eq('id',local);
  if(error){fail(error);return false}setErr('');setBrand(b=>({...b,...patch}));return true};
 const toggleLang=code=>{
  const cur=brand?.menu_languages||[];
  const next=TR_LANGS.map(([c])=>c).filter(c=>c===code?!cur.includes(c):cur.includes(c));
  saveBrand({menu_languages:next});
 };
 const openTr=i=>{setErr('');setTrErr('');setTrLang('en');
  const data={};
  for(const [code] of TR_LANGS){const d=i.translations?.[code]||{};data[code]={name:d.name||'',description:d.description||'',details:d.details||'',allergens:d.allergens||'',ingredients:{...(d.ingredients||{})}}}
  setTrl({id:i.id,name:i.name,ings:(i.ingredients||[]).map(x=>({id:x.id,name:x.name})),data});
 };
 const setTrField=(key,val)=>setTrl(s=>({...s,data:{...s.data,[trLang]:{...s.data[trLang],[key]:val}}}));
 const setTrIng=(id,val)=>setTrl(s=>({...s,data:{...s.data,[trLang]:{...s.data[trLang],ingredients:{...s.data[trLang].ingredients,[id]:val}}}}));
 const saveTr=async()=>{
  if(!trl)return;
  const clean={};
  for(const [code] of TR_LANGS){
   const d=trl.data[code]||{},entry={};
   for(const k of ['name','description','details','allergens'])if((d[k]||'').trim())entry[k]=d[k].trim();
   const ings={};
   for(const ing of trl.ings){const v=(d.ingredients?.[ing.id]||'').trim();if(v)ings[ing.id]=v}
   if(Object.keys(ings).length)entry.ingredients=ings;
   if(Object.keys(entry).length)clean[code]=entry;
  }
  const ok=await upd(trl.id,{translations:clean});
  if(ok)setTrl(null);else setTrErr('No se pudo guardar. Revisá la conexión e intentá de nuevo.');
 };
 const openCatTr=()=>{setErr('');setCatErr('');setCatTr(JSON.parse(JSON.stringify(brand?.category_translations||{})))};
 const saveCatTr=async()=>{
  if(!catTr)return;
  const cats=[...new Set(items.map(x=>x.category).filter(Boolean))];
  const clean={};
  for(const c of cats){const entry={};for(const [code] of TR_LANGS){const v=(catTr[c]?.[code]||'').trim();if(v)entry[code]=v}if(Object.keys(entry).length)clean[c]=entry}
  const ok=await saveBrand({category_translations:clean});
  if(ok)setCatTr(null);else setCatErr('No se pudo guardar. Revisá la conexión e intentá de nuevo.');
 };
 const openIng=i=>{setErr('');setIngErr('');setIng({id:i.id,name:i.name,list:(i.ingredients||[]).map(x=>({...x}))})};
 const addIng=()=>setIng(s=>({...s,list:[...s.list,{id:uid(),name:'',removable:true}]}));
 const setIngRow=(id,patch)=>setIng(s=>({...s,list:s.list.map(x=>x.id===id?{...x,...patch}:x)}));
 const delIng=id=>setIng(s=>({...s,list:s.list.filter(x=>x.id!==id)}));
 const saveIng=async()=>{
  if(!ing)return;
  const list=ing.list.map(x=>({id:x.id,name:x.name.trim(),removable:!!x.removable})).filter(x=>x.name);
  const names=list.map(x=>x.name.toLowerCase());
  if(new Set(names).size!==names.length)return setIngErr('No repitas el mismo ingrediente en un plato.');
  const ok=await upd(ing.id,{ingredients:list});
  if(ok)setIng(null);else setIngErr('No se pudo guardar. Revisá la conexión e intentá de nuevo.');
 };
 const setLogo=async file=>{
  if(!file)return;
  if(!file.type.startsWith('image/'))return setErr('Elige una imagen (JPG, PNG o WebP).');
  try{
   const blob=await shrink(file,400),path=`${local}/logo-${uid()}.jpg`;
   const {error}=await sb.storage.from('menu-photos').upload(path,blob,{contentType:'image/jpeg'});
   if(error)return fail(error);
   if(brand?.logo_path)sb.storage.from('menu-photos').remove([brand.logo_path]);
   await saveBrand({logo_path:path});
  }catch{setErr('No se pudo leer la imagen. Prueba con otra (JPG o PNG).')}};
 const cats=[...new Set(items.map(x=>x.category).filter(Boolean))];
 const catOf=i=>i.category||NO_CAT;
 const tabCats=[...cats,...(items.some(i=>!i.category)?[NO_CAT]:[])];
 const catCounts={};
 for(const i of items){const k=catOf(i);catCounts[k]=(catCounts[k]||0)+1}
 const mq=menuQuery.trim(),tokens=norm(mq).split(/\s+/).filter(Boolean),searching=tokens.length>0;
 const cc=searching?ALL_CATS:(menuCat===ALL_CATS||tabCats.includes(menuCat))?menuCat:ALL_CATS;
 const shown=searching?items.filter(i=>{const hay=searchText(i);return tokens.every(t=>hay.includes(t))}):cc===ALL_CATS?items:items.filter(i=>catOf(i)===cc);
 const groups=[];
 for(const i of shown){const n=catOf(i);let g=groups.find(x=>x.name===n);if(!g){g={name:n,items:[]};groups.push(g)}g.items.push(i)}
 const reviewAvg=reviews.length?reviews.reduce((s,r)=>s+r.rating,0)/reviews.length:0;
 const addTable=async()=>{
  const {error}=await sb.from('tables').insert({local_id:local,number:nt+1});
  if(error)fail(error);else load()};
 const createAccount=async()=>{
  setStaffErr('');setStaffOk('');
  const name=nwStaff.n.trim(),username=nwStaff.u.trim().toLowerCase().replace(/^@+/,''),pass=nwStaff.p;
  if(!name)return setStaffErr(ERR.nombre_invalido);
  if(!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username))return setStaffErr(ERR.usuario_invalido);
  if(pass.length<6)return setStaffErr(ERR.clave_corta);
  const {error}=await sb.rpc('create_staff_account',{p_local:local,p_name:name,p_username:username,p_password:pass,p_role:nwStaff.r});
  if(error)return failStaff(error);
  setNwStaff(prev=>({n:'',u:'',p:'',r:prev.r}));
  setStaffOk(`Cuenta creada para ${name}. Entra en /staff con el usuario «${username}» y la contraseña que elegiste.`);
  load()};
 const addStaff=async()=>{
  setStaffErr('');setStaffOk('');
  if(!mailStaff.e.trim())return setStaffErr('Escribe el email de la persona.');
  const {error}=await sb.rpc('add_staff',{p_local:local,p_email:mailStaff.e.trim().toLowerCase(),p_role:mailStaff.r});
  if(error)return failStaff(error);setMailStaff(prev=>({...prev,e:''}));load()};
 const savePw=async()=>{
  if(!pwFor)return;
  setStaffErr('');setStaffOk('');
  if((pwFor.p||'').length<6)return setStaffErr(ERR.clave_corta);
  const {error}=await sb.rpc('set_staff_password',{p_local:local,p_user:pwFor.id,p_password:pwFor.p});
  if(error)return failStaff(error);
  const label=pwFor.label;
  setPwFor(null);
  setStaffOk(`Contraseña actualizada para ${label}. Se cerraron sus sesiones abiertas.`);
 };
 const rmStaff=async u=>{
  const persona=staff.find(x=>x.user_id===u);
  const label=persona?.name||persona?.username||persona?.email||'Esta persona';
  const ok=await cf.ask({eyebrow:'Personal',title:'¿Quitar a esta persona?',message:`${label} ya no tendrá acceso a este local.${persona?.managed?' Su cuenta de usuario quedará deshabilitada.':''}`,confirmLabel:'Quitar del personal'});
  if(!ok)return;
  setStaffErr('');setStaffOk('');
  const {error}=await sb.rpc('remove_staff',{p_local:local,p_user:u});
  if(error)failStaff(error);else{setPwFor(null);load()}};
 const setPinField=(k,v)=>setPinF(s=>({...s,[k]:String(v||'').replace(/\D/g,'').slice(0,6)}));
 const changePin=async e=>{
  if(e)e.preventDefault();
  setPinErr('');setPinOk('');
  if(!/^\d{4,6}$/.test(pinF.cur))return setPinErr('Ingresá tu PIN actual de 4 a 6 números.');
  if(!/^\d{4,6}$/.test(pinF.nw))return setPinErr('El PIN nuevo debe tener entre 4 y 6 números.');
  if(pinF.nw!==pinF.nw2)return setPinErr('Los PIN nuevos no coinciden.');
  setPinBusy(true);
  const {data,error}=await sb.rpc('change_owner_pin',{p_current:pinF.cur,p_new:pinF.nw});
  setPinBusy(false);
  if(error){
   if(error.message==='pin_invalido')return setPinErr('El PIN debe tener entre 4 y 6 números.');
   if(error.message==='no_autorizado')return setPinErr('Solo el dueño puede cambiar el PIN.');
   return setPinErr('No se pudo cambiar el PIN. Revisá la conexión e intentá de nuevo.');
  }
  if(!data?.ok){
   if(data?.error==='pin_incorrecto')return setPinErr(data.attempts_left===1?'El PIN actual es incorrecto. Te queda 1 intento.':`El PIN actual es incorrecto. Te quedan ${data.attempts_left} intentos.`);
   if(data?.error==='pin_bloqueado')return setPinErr(`Demasiados intentos. Esperá ${data.retry_after} s para volver a probar.`);
   if(data?.error==='pin_no_configurado')return setPinErr('Todavía no tenés un PIN creado.');
   return setPinErr('No se pudo cambiar el PIN.');
  }
  setPinF({cur:'',nw:'',nw2:''});setPinOk('PIN actualizado. Usalo la próxima vez que abras Dueño.');
 };

 return <div className="owner">
  {err&&<p className="err">{err}</p>}
  <div className="page-head">
   <div>
    <span className="overline">Administración</span>
    <h1>Panel del dueño</h1>
    <p>Ventas, menú y operación de {brand?.name||'tu local'}.</p>
   </div>
   <div className="page-tools"><button onClick={load}>Actualizar</button></div>
  </div>

  {sales&&<div className="stats">
   <div className="stat-card"><span className="stat-label">Pedidos</span><strong className="stat-value">{sales.orders}</strong></div>
   <div className="stat-card"><span className="stat-label">Cobrado</span><strong className="stat-value">{money(sales.paid_cents)}</strong></div>
   <div className="stat-card"><span className="stat-label">Más vendidos</span>
    {sales.top?.length?<div className="top-list">{sales.top.map(t=><div key={t.name}><b>{t.qty}×</b> {t.name}</div>)}</div>:<span className="mu">Sin ventas todavía</span>}
   </div>
  </div>}

  <h2>Reseñas</h2>
  <div className="card rev-card">
   {reviews.length?<>
    <div className="rev-sum">
     <b>{reviewAvg.toFixed(1)}</b>
     <div>
      <span className="rev-stars" aria-hidden="true">{[1,2,3,4,5].map(n=><i key={n} className={n<=Math.round(reviewAvg)?'on':''}>★</i>)}</span>
      <span className="mu">{reviews.length} {reviews.length===1?'reseña':'reseñas'}</span>
     </div>
    </div>
    <div className="rev-list">
     {reviews.map(r=><div className="rev-row" key={r.id}>
      <div className="rev-head">
       <span className="rev-stars" aria-label={`${r.rating} de 5 estrellas`}>{[1,2,3,4,5].map(n=><i key={n} className={n<=r.rating?'on':''}>★</i>)}</span>
       <span className="mu">Mesa {r.table_number??'—'} · {new Date(r.created_at).toLocaleDateString('es-AR')}</span>
      </div>
      {r.comment&&<p className="rev-text">{r.comment}</p>}
     </div>)}
    </div>
   </>:<p className="mu" style={{margin:0}}>Todavía no hay reseñas. Aparecen acá cuando los clientes pagan la cuenta y dejan su experiencia.</p>}
  </div>

  {brand&&<>
   <h2>Marca del local</h2>
   <div className="card brand-card">
    <label className="field"><span>Nombre</span>
     <input defaultValue={brand.name} placeholder="Nombre del local" onBlur={e=>{const n=e.target.value.trim();if(n&&n!==brand.name)saveBrand({name:n})}}/>
    </label>
    <div>
     <span className="field-label">Color de marca</span>
     <div className="color-row">
      {COLORS.map(c=><button key={c} type="button" aria-label={c} className={`color-dot ${brand.brand_color===c?'on':''}`} onClick={()=>saveBrand({brand_color:c})} style={{background:c}}/>)}
     </div>
    </div>
    <label className="field"><span>Zona horaria</span>
     <input defaultValue={brand.time_zone} placeholder="Zona horaria (ej: America/Argentina/Buenos_Aires)"
      onBlur={e=>{const t=e.target.value.trim();if(!t||t===brand.time_zone)return;
       if(!validTz(t)){e.target.value=brand.time_zone||'';return setErr('Zona horaria inválida. Ejemplo: America/Argentina/Buenos_Aires')}
       saveBrand({time_zone:t})}}/>
    </label>
    <div>
     <span className="field-label">Idiomas de la carta</span>
     <div className="lang-row">
      {TR_LANGS.map(([code,label])=><label className="check" key={code}><input type="checkbox" checked={(brand.menu_languages||[]).includes(code)} onChange={()=>toggleLang(code)}/> {label}</label>)}
     </div>
     <p className="mu" style={{margin:'6px 0 0'}}>El español siempre está disponible. Si un plato no tiene traducción, se muestra en español.</p>
    </div>
    <div className="field"><span>Flujo de cocina</span>
     <CustomSelect value={brand.kitchen_mode||'simple'} onChange={v=>saveBrand({kitchen_mode:v})} options={FLOW_OPTS} ariaLabel="Flujo de cocina" />
    </div>
    <p className="mu" style={{margin:'-4px 0 0'}}>{FLOWS[brand.kitchen_mode||'simple']?.help} Podés cambiarlo cuando quieras.</p>
    <div className="logo-row">
     {brand.logo_path?<img className="logo-preview" src={photo(brand.logo_path)} alt=""/>:<span className="thumb-empty">Sin logo</span>}
     <label className="chip file-chip">{brand.logo_path?'Cambiar logo':'Subir logo'}<input type="file" accept="image/*" style={{display:'none'}} onChange={e=>{setLogo(e.target.files[0]);e.target.value=''}}/></label>
    </div>
   </div>

   <h2>Cobros</h2>
   <div className="card pay-card">
    <label className="switch">
     <input type="checkbox" checked={!!brand.online_payments} onChange={e=>saveBrand({online_payments:e.target.checked})}/>
     <span className="switch-track"><span className="switch-thumb"/></span>
     <span><b>Aceptar pagos online</b><small>Mercado Pago Checkout Pro</small></span>
    </label>
    <p className="mu" style={{margin:'10px 0 0'}}>El cliente paga desde el celular y la mesa se acredita automáticamente. Requiere configurar las funciones de pago y las credenciales de Mercado Pago.</p>
   </div>
  </>}

  <h2>Menú</h2>
  <p className="mu" style={{margin:'0 0 12px'}}>Cada categoría aparece como una sección en esta lista y como una pestaña en la carta del cliente. Usá las categorías o el buscador para encontrar un plato por nombre, categoría o ingrediente.</p>
  {brand&&cats.length>0&&<div className="card">
   <div className="row" style={{flexWrap:'wrap'}}>
    <div><b>Categorías en otros idiomas</b><p className="mu" style={{margin:'2px 0 0'}}>Así se ven las pestañas y los títulos de sección en la carta del cliente.</p></div>
    <button onClick={openCatTr}>Traducir categorías</button>
   </div>
  </div>}
  <div className="card">
   <div className="add-dish-grid">
    <input placeholder="Nombre del plato" value={nw.n} onChange={e=>setNw({...nw,n:e.target.value})}/>
    <input placeholder="Precio (ej: 14500)" inputMode="decimal" value={nw.p} onChange={e=>setNw({...nw,p:e.target.value})}/>
    <button className="pri" onClick={add}>Agregar plato</button>
   </div>
  </div>
  {items.length>0&&<div className="menu-browse">
   <div className={'menu-search'+(menuFocus?' focus':'')}>
    <span className="menu-search-ic" aria-hidden="true">{SEARCH_ICON}</span>
    <input type="search" value={menuQuery} placeholder="Buscar por plato, categoría o ingrediente" aria-label="Buscar en el menú" autoComplete="off" spellCheck="false"
     onFocus={()=>setMenuFocus(true)} onBlur={()=>setMenuFocus(false)}
     onChange={e=>{const v=e.target.value;setMenuQuery(v);if(v.trim())setMenuCat(ALL_CATS)}}
     onKeyDown={e=>{if(e.key==='Escape'&&menuQuery){e.preventDefault();setMenuQuery('')}}}/>
    {menuQuery&&<button type="button" className="menu-search-x" aria-label="Limpiar búsqueda" onClick={()=>setMenuQuery('')}>✕</button>}
   </div>
   {!searching&&<div className="menu-cats" role="group" aria-label="Filtrar por categoría">
    {[ALL_CATS,...tabCats].map(c=><button type="button" key={c} className={c===cc?'on':''} aria-pressed={c===cc} onClick={()=>setMenuCat(c)}>
     {c===ALL_CATS?'Todo':c}<span className="menu-cat-n">{c===ALL_CATS?items.length:catCounts[c]||0}</span>
    </button>)}
   </div>}
  </div>}
  {searching&&groups.length>0&&<p className="mu menu-res" role="status">{shown.length===1?`1 plato encontrado para «${mq}»`:`${shown.length} platos encontrados para «${mq}»`}</p>}
  {groups.map(g=><section className="menu-sec" key={g.name}>
   <div className="menu-sec-head">
    <h3>{g.name}</h3>
    <span className="menu-sec-count">{g.items.length}</span>
   </div>
   <div className="menu-grid">
    {g.items.map(i=><div className="card menu-card" key={i.id+':'+rev}>
     <div className="menu-photo-row">
      {i.image_path?<img className="thumb" src={photo(i.image_path)} alt=""/>:<span className="thumb-empty">Sin foto</span>}
      <div className="menu-photo-actions">
       <label className="chip file-chip">{i.image_path?'Cambiar foto':'Subir foto'}<input type="file" accept="image/*" style={{display:'none'}} onChange={e=>{setPhoto(i,e.target.files[0]);e.target.value=''}}/></label>
       {i.image_path&&<button className="ghost" onClick={()=>rmPhoto(i)}>Quitar</button>}
      </div>
     </div>
     <input defaultValue={i.name} onBlur={e=>upd(i.id,{name:e.target.value.trim()||i.name})}/>
     <input defaultValue={i.description} placeholder="Descripción corta" onBlur={e=>upd(i.id,{description:e.target.value.trim()})}/>
     <CategoryPicker value={i.category||''} options={cats} onCommit={v=>{upd(i.id,{category:v});if(cc!==ALL_CATS)setMenuCat(ALL_CATS)}}/>
     <textarea rows={3} defaultValue={i.details} placeholder="Qué contiene: ingredientes, acompañamientos, peso…" onBlur={e=>upd(i.id,{details:e.target.value.trim()})}/>
     <textarea rows={2} defaultValue={i.allergens} placeholder="Alérgenos: gluten, lácteos, frutos secos…" onBlur={e=>upd(i.id,{allergens:e.target.value.trim()})}/>
     <div className="price-stock">
      <label className="field"><span>Precio $</span>
       <input inputMode="decimal" defaultValue={i.price_cents/100} onBlur={e=>{const c=Math.round(num(e.target.value)*100);if(c>=0)upd(i.id,{price_cents:c})}}/>
      </label>
      <label className="field"><span>Stock</span>
       <input inputMode="numeric" placeholder="sin control" defaultValue={i.stock??''} onBlur={e=>{const v=e.target.value.trim();upd(i.id,{stock:v===''?null:Math.max(0,parseInt(v)||0)})}}/>
      </label>
     </div>
     <button className="ghost ing-open" onClick={()=>openIng(i)}>
      {i.ingredients?.length?`Ingredientes (${i.ingredients.length})`:'+ Agregar ingredientes'}
     </button>
     {(()=>{const n=TR_LANGS.filter(([code])=>i.translations?.[code]?.name).length;return <button className="ghost ing-open" onClick={()=>openTr(i)}>
      {n?`Traducciones (${n}/3)`:'+ Agregar traducciones'}
     </button>})()}
     <div className="menu-footer">
      <label className="check"><input type="checkbox" checked={i.available} onChange={e=>upd(i.id,{available:e.target.checked})}/> Disponible</label>
      <button className="ghost danger-text" onClick={()=>del(i)}>Eliminar</button>
     </div>
    </div>)}
   </div>
  </section>)}
  {!groups.length&&<div className="menu-empty">
   {searching?<><p>No encontramos platos para «{mq}».</p><button onClick={()=>setMenuQuery('')}>Limpiar búsqueda</button></>:<p>Todavía no hay platos en la carta. Agregá el primero con el formulario de arriba.</p>}
  </div>}

  <h2>Mesas</h2>
  <div className="card table-manage">
   <div><b>{nt} mesas</b><p className="mu" style={{margin:'2px 0 0'}}>Cada mesa tiene su QR para imprimir.</p></div>
   <button onClick={addTable}>+ Agregar mesa {nt+1}</button>
  </div>

  <h2>Personal</h2>
  <p className="mu">Creá la cuenta de cada persona del equipo con nombre, usuario y contraseña. Entra en /staff con ese usuario, sin necesidad de email. Si alguien ya tiene su propia cuenta con email, también podés agregarla abajo.</p>
  {staffErr&&<p className="err staff-msg" role="alert">{staffErr}</p>}
  {staffOk&&<p className="ok-msg staff-msg" role="status">{staffOk}</p>}
  <div className="staff-list">
   {staff.map(s=>{
    const label=s.name||(s.managed?s.username:s.email)||'Sin nombre';
    const sub=s.managed?`Usuario: ${s.username}`:(s.name?s.email:'');
    const open=pwFor?.id===s.user_id;
    return <div className={`staff-row${open?' open':''}`} key={s.user_id}>
     <div className="staff-info">
      <b>{label}</b> <span className="chip">{ROLES[s.role]}</span>
      {sub&&<small>{sub}</small>}
     </div>
     <div className="staff-actions">
      {s.managed&&<button className="ghost" onClick={()=>{setStaffErr('');setStaffOk('');setPwFor(open?null:{id:s.user_id,label,p:''})}}>{open?'Cancelar':'Cambiar clave'}</button>}
      {s.user_id!==me&&<button className="ghost danger-text" onClick={()=>rmStaff(s.user_id)}>Quitar</button>}
     </div>
     {open&&<div className="staff-pw">
      <input type="password" autoComplete="new-password" placeholder={`Nueva contraseña para ${label}`} value={pwFor.p} onChange={e=>setPwFor(prev=>({...prev,p:e.target.value}))} onKeyDown={e=>{if(e.key==='Enter')savePw()}}/>
      <button className="pri" onClick={savePw}>Guardar clave</button>
     </div>}
    </div>;
   })}
  </div>
  <div className="card staff-create">
   <div className="staff-create-head">
    <b>Crear cuenta de empleado</b>
    <p className="mu">La persona inicia sesión en /staff con el usuario y la contraseña que elijas acá.</p>
   </div>
   <div className="staff-form-grid">
    <label className="field"><span>Nombre</span>
     <input placeholder="Ej: Juan" value={nwStaff.n} autoComplete="off" onChange={e=>setNwStaff({...nwStaff,n:e.target.value})}/>
    </label>
    <label className="field"><span>Usuario</span>
     <input placeholder="Ej: juan" value={nwStaff.u} autoComplete="off" autoCapitalize="none" spellCheck="false" onChange={e=>setNwStaff({...nwStaff,u:e.target.value})}/>
    </label>
    <label className="field"><span>Contraseña</span>
     <input type="password" placeholder="Mínimo 6 caracteres" value={nwStaff.p} autoComplete="new-password" onChange={e=>setNwStaff({...nwStaff,p:e.target.value})}/>
    </label>
    <div className="field"><span>Rol</span>
     <CustomSelect value={nwStaff.r} onChange={v=>setNwStaff(prev=>({...prev,r:v}))} options={ROLE_OPTS} ariaLabel="Rol de la persona" />
    </div>
   </div>
   <div className="row"><button className="pri" onClick={createAccount}>Crear cuenta</button></div>
   <p className="mu staff-help">Usuario: de 3 a 24 caracteres, en minúsculas, sin espacios (letras, números, punto, guion o guion bajo). Anotá la contraseña y pasásela a la persona.</p>
  </div>
  <button className="ghost staff-toggle" onClick={()=>{setAddByEmail(v=>!v);setStaffErr('');setStaffOk('')}}>{addByEmail?'Ocultar alta por email':'¿Ya tiene cuenta con su email? Agregar por email'}</button>
  {addByEmail&&<div className="card add-staff">
   <input type="email" placeholder="Email de la persona" value={mailStaff.e} onChange={e=>setMailStaff({...mailStaff,e:e.target.value})}/>
   <CustomSelect value={mailStaff.r} onChange={v=>setMailStaff(prev=>({...prev,r:v}))} options={ROLE_OPTS} ariaLabel="Rol de la persona" />
   <button className="pri" onClick={addStaff}>Agregar por email</button>
  </div>}

  <h2>Seguridad</h2>
  <p className="mu" style={{margin:'0 0 12px'}}>El PIN se pide cada vez que abrís la pestaña Dueño. Son de 4 a 6 números y se guarda de forma segura. Si lo olvidás, podés restablecerlo desde la pantalla de bloqueo con la contraseña de tu cuenta.</p>
  <div className="card pin-owner">
   <div className="pin-owner-head"><b>Cambiar PIN de dueño</b><span className="chip">Protegido</span></div>
   <form className="pin-form" onSubmit={changePin} noValidate>
    <label className="field"><span>PIN actual</span>
     <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="••••" value={pinF.cur} onChange={e=>setPinField('cur',e.target.value)}/>
    </label>
    <label className="field"><span>PIN nuevo</span>
     <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="4 a 6 números" value={pinF.nw} onChange={e=>setPinField('nw',e.target.value)}/>
    </label>
    <label className="field"><span>Repetir PIN nuevo</span>
     <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="••••" value={pinF.nw2} onChange={e=>setPinField('nw2',e.target.value)}/>
    </label>
    <button className="pri" type="submit" disabled={pinBusy}>{pinBusy?'Guardando…':'Cambiar PIN'}</button>
   </form>
   {pinErr&&<p className="err" role="alert" style={{marginTop:12}}>{pinErr}</p>}
   {pinOk&&<p className="ok-msg" role="status">{pinOk}</p>}
  </div>
  {ing&&<div className="qr-modal" role="dialog" aria-modal="true" aria-label={`Ingredientes de ${ing.name}`} onClick={e=>{if(e.target===e.currentTarget)setIng(null)}}>
   <div className="ing-box" onClick={e=>e.stopPropagation()}>
    <div className="ing-head">
     <div><span className="overline">Ingredientes</span><h2 style={{margin:'2px 0 4px'}}>{ing.name}</h2></div>
     <button className="ing-x" aria-label="Cerrar" onClick={()=>setIng(null)}>✕</button>
    </div>
    <p className="mu" style={{margin:'0 0 12px'}}>Todos se pueden sacar por defecto. Destildá los que van siempre, como el pan o la carne.</p>
    {(ingErr||err)&&<p className="err">{ingErr||err}</p>}
    <div className="ing-list">
     {ing.list.map(x=><div className="ing-row" key={x.id}>
      <input value={x.name} maxLength={40} placeholder="Ej: Cebolla" onChange={e=>setIngRow(x.id,{name:e.target.value})}/>
      <label className="check"><input type="checkbox" checked={x.removable} onChange={e=>setIngRow(x.id,{removable:e.target.checked})}/> Se puede sacar</label>
      <button className="ghost danger-text" onClick={()=>delIng(x.id)}>Quitar</button>
     </div>)}
     {!ing.list.length&&<p className="mu" style={{margin:'4px 0'}}>Todavía no cargaste ingredientes. Si no cargás ninguno, el plato se pide como siempre.</p>}
    </div>
    <div className="ing-actions">
     <button className="ghost" onClick={addIng}>+ Agregar ingrediente</button>
     <div style={{display:'flex',gap:8}}>
      <button className="ghost" onClick={()=>setIng(null)}>Cancelar</button>
      <button className="pri" onClick={saveIng}>Guardar</button>
     </div>
    </div>
   </div>
  </div>}
  {catTr&&<div className="qr-modal" role="dialog" aria-modal="true" aria-label="Traducciones de categorías" onClick={e=>{if(e.target===e.currentTarget)setCatTr(null)}}>
   <div className="ing-box" onClick={e=>e.stopPropagation()}>
    <div className="ing-head">
     <div><span className="overline">Categorías</span><h2 style={{margin:'2px 0 4px'}}>Traducciones de categorías</h2></div>
     <button className="ing-x" aria-label="Cerrar" onClick={()=>setCatTr(null)}>✕</button>
    </div>
    <p className="mu" style={{margin:'0 0 12px'}}>Así se ven las pestañas y los títulos de sección en la carta. Dejá vacío lo que quieras mantener en español.</p>
    {(catErr||err)&&<p className="err">{catErr||err}</p>}
    <div className="cat-tr-list">
     {cats.map(c=><div className="cat-tr-row" key={c}>
      <b>{c}</b>
      {TR_LANGS.map(([code,label])=><label className="field" key={code}><span>{label}</span>
       <input value={catTr[c]?.[code]||''} maxLength={40} placeholder={c} onChange={e=>setCatTr(s=>({...s,[c]:{...(s[c]||{}),[code]:e.target.value}}))}/>
      </label>)}
     </div>)}
    </div>
    <div className="ing-actions">
     <span/>
     <div style={{display:'flex',gap:8}}>
      <button className="ghost" onClick={()=>setCatTr(null)}>Cancelar</button>
      <button className="pri" onClick={saveCatTr}>Guardar</button>
     </div>
    </div>
   </div>
  </div>}
  {trl&&<div className="qr-modal" role="dialog" aria-modal="true" aria-label={`Traducciones de ${trl.name}`} onClick={e=>{if(e.target===e.currentTarget)setTrl(null)}}>
   <div className="ing-box" onClick={e=>e.stopPropagation()}>
    <div className="ing-head">
     <div><span className="overline">Traducciones</span><h2 style={{margin:'2px 0 4px'}}>{trl.name}</h2></div>
     <button className="ing-x" aria-label="Cerrar" onClick={()=>setTrl(null)}>✕</button>
    </div>
    <div className="tr-tabs" role="tablist" aria-label="Idioma">
     {TR_LANGS.map(([code,label])=><button key={code} type="button" role="tab" aria-selected={trLang===code} className={trLang===code?'on':''} onClick={()=>setTrLang(code)}>{label}</button>)}
    </div>
    <p className="mu" style={{margin:'6px 0 10px'}}>Lo que dejes vacío se muestra en español. El nombre del plato es lo más importante.</p>
    {(trErr||err)&&<p className="err">{trErr||err}</p>}
    <div className="tr-fields">
     <label className="field"><span>Nombre del plato ({TR_LABEL[trLang]})</span>
      <input value={trl.data[trLang].name} maxLength={120} placeholder={trl.name} onChange={e=>setTrField('name',e.target.value)}/>
     </label>
     <label className="field"><span>Descripción corta</span>
      <input value={trl.data[trLang].description} maxLength={180} onChange={e=>setTrField('description',e.target.value)}/>
     </label>
     <label className="field"><span>Qué contiene</span>
      <textarea rows={2} value={trl.data[trLang].details} onChange={e=>setTrField('details',e.target.value)}/>
     </label>
     <label className="field"><span>Alérgenos</span>
      <input value={trl.data[trLang].allergens} onChange={e=>setTrField('allergens',e.target.value)}/>
     </label>
    </div>
    {trl.ings.length>0&&<>
     <h3 style={{margin:'16px 0 2px',fontSize:18}}>Ingredientes</h3>
     <p className="mu" style={{margin:'0 0 6px'}}>Nombre de cada ingrediente en {TR_LABEL[trLang]}.</p>
     <div className="ing-list">
      {trl.ings.map(x=><div className="tr-ing" key={x.id}><span>{x.name}</span><input value={trl.data[trLang].ingredients[x.id]||''} maxLength={60} placeholder={x.name} onChange={e=>setTrIng(x.id,e.target.value)}/></div>)}
     </div>
    </>}
    <div className="ing-actions">
     <span/>
     <div style={{display:'flex',gap:8}}>
      <button className="ghost" onClick={()=>setTrl(null)}>Cancelar</button>
      <button className="pri" onClick={saveTr}>Guardar traducciones</button>
     </div>
    </div>
   </div>
  </div>}
  <Confirm {...cf.dialog}/>
 </div>;
}
