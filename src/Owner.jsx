import {useEffect,useState,useCallback} from 'react';
import {sb} from './supabase.js';
import {photo} from './photo.js';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',waiter:'Mozo'};
const ERR={
 usuario_no_registrado:'Esa persona todavía no creó su cuenta en /staff (botón Crear cuenta).',
 no_podes_quitarte:'No podés quitarte a vos mismo.',
 ultimo_dueno:'El local debe tener al menos un dueño.',
 staff_inexistente:'Esa persona ya no pertenece al local.',
 rol_invalido:'Ese rol no es válido.',
 no_autorizado:'No tenés permiso para hacer esa acción.',
 local_inexistente:'El local no existe.'
};
const TA={background:'var(--cd)',border:'1px solid var(--bd)',borderRadius:10,padding:8,font:'inherit',color:'inherit',width:'100%'};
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
const num=s=>parseFloat(String(s).replace(',','.'));
const validTz=t=>{try{new Intl.DateTimeFormat('en',{timeZone:t});return true}catch{return false}};

export default function Owner({local,me}){
 const [sales,setSales]=useState(null),[items,setItems]=useState([]),[staff,setStaff]=useState([]),[nt,setNt]=useState(0);
 const [brand,setBrand]=useState(null),[err,setErr]=useState(''),[rev,setRev]=useState(0),[nw,setNw]=useState({n:'',p:''}),[st,setSt]=useState({e:'',r:'waiter'});
 const fail=e=>setErr(ERR[e.message]||e.message);
 const load=useCallback(async()=>{
  const [a,b,c,d]=await Promise.all([
   sb.rpc('sales_today',{p_local:local}),
   sb.from('menu_items').select('*').eq('local_id',local).order('sort').order('name'),
   sb.rpc('list_staff',{p_local:local}),
   sb.from('tables').select('number').eq('local_id',local).order('number',{ascending:false}).limit(1)]);
  if(a.error)fail(a.error);else setSales(a.data);
  if(b.error)fail(b.error);else{setItems(b.data);setRev(r=>r+1)}
  if(c.error)fail(c.error);else setStaff(c.data);
  setNt(d.data?.[0]?.number||0);
  const e=await sb.from('locals').select('name,brand_color,logo_path,time_zone,online_payments').eq('id',local).single();
  if(!e.error)setBrand(e.data)},[local]);
 useEffect(()=>{load()},[load]);

 const upd=async(id,patch)=>{
  const {error}=await sb.from('menu_items').update(patch).eq('id',id);
  if(error)return fail(error);setErr('');setItems(is=>is.map(x=>x.id===id?{...x,...patch}:x))};
 const add=async()=>{
  const c=Math.round(num(nw.p)*100);
  if(!nw.n.trim()||!(c>=0))return setErr('Escribe el nombre y un precio válido.');
  const {error}=await sb.from('menu_items').insert({local_id:local,name:nw.n.trim(),price_cents:c,sort:items.length+1});
  if(error)return fail(error);setNw({n:'',p:''});setErr('');load()};
 const del=async i=>{
  if(!confirm(`¿Eliminar "${i.name}"? Los pedidos anteriores no se borran.`))return;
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
  if(error)return fail(error);setErr('');setBrand(b=>({...b,...patch}))};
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
 const addTable=async()=>{
  const {error}=await sb.from('tables').insert({local_id:local,number:nt+1});
  if(error)fail(error);else load()};
 const addStaff=async()=>{
  if(!st.e.trim())return setErr('Escribí el email de la persona.');
  const {error}=await sb.rpc('add_staff',{p_local:local,p_email:st.e.trim().toLowerCase(),p_role:st.r});
  if(error)return fail(error);setSt({...st,e:''});setErr('');load()};
 const rmStaff=async u=>{
  if(!confirm('¿Quitar a esta persona del local?'))return;
  const {error}=await sb.rpc('remove_staff',{p_local:local,p_user:u});
  if(error)fail(error);else load()};

 return <>
  {err&&<p className="err">{err}</p>}
  <div className="row"><h2 style={{margin:0}}>Ventas de hoy</h2><button onClick={load}>Actualizar</button></div>
  {sales&&<div className="cols" style={{marginTop:8}}>
   <div className="card"><span className="mu">Pedidos</span><h1>{sales.orders}</h1></div>
   <div className="card"><span className="mu">Cobrado</span><h1>{money(sales.paid_cents)}</h1></div>
   <div className="card"><span className="mu">Más vendidos</span>{sales.top?.length?sales.top.map(t=><div key={t.name}>{t.qty}× {t.name}</div>):<div>—</div>}</div></div>}

  {brand&&<><h2>Marca del local</h2>
  <div className="card" style={{display:'grid',gap:8}}>
   <input defaultValue={brand.name} placeholder="Nombre del local" onBlur={e=>{const n=e.target.value.trim();if(n&&n!==brand.name)saveBrand({name:n})}}/>
   <div className="row" style={{justifyContent:'flex-start',gap:8,flexWrap:'wrap'}}>
    {COLORS.map(c=><button key={c} aria-label={c} onClick={()=>saveBrand({brand_color:c})} style={{width:36,height:36,borderRadius:'50%',background:c,padding:0,border:brand.brand_color===c?'3px solid var(--tx)':'1px solid var(--bd)'}}/>)}</div>
   <input defaultValue={brand.time_zone} placeholder="Zona horaria (ej: America/Argentina/Buenos_Aires)"
    onBlur={e=>{const t=e.target.value.trim();if(!t||t===brand.time_zone)return;
     if(!validTz(t)){e.target.value=brand.time_zone||'';return setErr('Zona horaria inválida. Ejemplo: America/Argentina/Buenos_Aires')}
     saveBrand({time_zone:t})}}/>
   <div className="row" style={{justifyContent:'flex-start',gap:10}}>
    {brand.logo_path?<img src={photo(brand.logo_path)} alt="" style={{width:64,height:64,objectFit:'cover',borderRadius:12}}/>:<span className="chip">Sin logo</span>}
    <label className="chip" style={{cursor:'pointer'}}>{brand.logo_path?'Cambiar logo':'Subir logo'}<input type="file" accept="image/*" style={{display:'none'}} onChange={e=>{setLogo(e.target.files[0]);e.target.value=''}}/></label></div></div>
  <h2>Cobros</h2>
  <div className="card" style={{display:'grid',gap:6}}>
   <label style={{display:'flex',alignItems:'center',gap:8}}><input type="checkbox" style={{width:'auto'}} checked={!!brand.online_payments} onChange={e=>saveBrand({online_payments:e.target.checked})}/> Aceptar pagos online con Mercado Pago</label>
   <p className="mu" style={{margin:0}}>El cliente paga desde el celular y la mesa se acredita automáticamente. Requiere configurar las funciones de pago y las credenciales de Mercado Pago.</p>
  </div></>}

  <h2>Menú</h2>
  <div className="card" style={{display:'grid',gap:6}}>
   <input placeholder="Nombre del plato" value={nw.n} onChange={e=>setNw({...nw,n:e.target.value})}/>
   <input placeholder="Precio en pesos (ej: 14500)" inputMode="decimal" value={nw.p} onChange={e=>setNw({...nw,p:e.target.value})}/>
   <button className="pri" onClick={add}>Agregar plato</button></div>
  <datalist id="cats">{[...new Set(items.map(x=>x.category).filter(Boolean))].map(c=><option key={c} value={c}/>)}</datalist>
  {items.map(i=><div className="card" key={i.id+':'+rev} style={{display:'grid',gap:6}}>
   <div className="row" style={{justifyContent:'flex-start',gap:10}}>
    {i.image_path?<img src={photo(i.image_path)} alt="" style={{width:64,height:64,objectFit:'cover',borderRadius:10}}/>:<span className="chip">Sin foto</span>}
    <label className="chip" style={{cursor:'pointer'}}>{i.image_path?'Cambiar foto':'Subir foto'}<input type="file" accept="image/*" style={{display:'none'}} onChange={e=>{setPhoto(i,e.target.files[0]);e.target.value=''}}/></label>
    {i.image_path&&<button onClick={()=>rmPhoto(i)}>Quitar</button>}</div>
   <input defaultValue={i.name} onBlur={e=>upd(i.id,{name:e.target.value.trim()||i.name})}/>
   <input defaultValue={i.description} placeholder="Descripción corta" onBlur={e=>upd(i.id,{description:e.target.value.trim()})}/>
   <input defaultValue={i.category} list="cats" placeholder="Categoría (ej: Hamburguesas, Bebidas)" onBlur={e=>upd(i.id,{category:e.target.value.trim()})}/>
   <textarea style={TA} rows={3} defaultValue={i.details} placeholder="Qué contiene: ingredientes, acompañamientos, peso…" onBlur={e=>upd(i.id,{details:e.target.value.trim()})}/>
   <textarea style={TA} rows={2} defaultValue={i.allergens} placeholder="Alérgenos: gluten, lácteos, frutos secos…" onBlur={e=>upd(i.id,{allergens:e.target.value.trim()})}/>
   <div className="row">
    <label>Precio $ <input style={{width:110}} inputMode="decimal" defaultValue={i.price_cents/100}
     onBlur={e=>{const c=Math.round(num(e.target.value)*100);if(c>=0)upd(i.id,{price_cents:c})}}/></label>
    <label>Stock <input style={{width:80}} inputMode="numeric" placeholder="sin control" defaultValue={i.stock??''}
     onBlur={e=>{const v=e.target.value.trim();upd(i.id,{stock:v===''?null:Math.max(0,parseInt(v)||0)})}}/></label></div>
   <div className="row"><label><input type="checkbox" style={{width:'auto'}} checked={i.available} onChange={e=>upd(i.id,{available:e.target.checked})}/> Disponible</label>
    <button onClick={()=>del(i)}>Eliminar</button></div></div>)}

  <h2>Mesas</h2>
  <div className="card row"><span>{nt} mesas</span><button onClick={addTable}>+ Agregar mesa {nt+1}</button></div>

  <h2>Personal</h2>
  <p className="mu">La persona primero debe crear su cuenta en /staff (botón "Crear cuenta"). Después la agregas aquí con su email.</p>
  {staff.map(s=><div className="card row" key={s.user_id}><span>{s.email} · <b>{ROLES[s.role]}</b></span>
   {s.user_id!==me&&<button onClick={()=>rmStaff(s.user_id)}>Quitar</button>}</div>)}
  <div className="card" style={{display:'grid',gap:6}}>
   <input placeholder="Email de la persona" value={st.e} onChange={e=>setSt({...st,e:e.target.value})}/>
   <select value={st.r} onChange={e=>setSt({...st,r:e.target.value})} style={{padding:8,borderRadius:10}}>
    {Object.entries(ROLES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
   <button className="pri" onClick={addStaff}>Agregar al personal</button></div>
 </>;
}
