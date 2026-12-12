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
 const [ing,setIng]=useState(null),[ingErr,setIngErr]=useState('');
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
  const e=await sb.from('locals').select('*').eq('id',local).single();
  if(!e.error)setBrand(e.data)},[local]);
 useEffect(()=>{load()},[load]);

 const upd=async(id,patch)=>{
  const {error}=await sb.from('menu_items').update(patch).eq('id',id);
  if(error){fail(error);return false}setErr('');setItems(is=>is.map(x=>x.id===id?{...x,...patch}:x));return true};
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
 const addTable=async()=>{
  const {error}=await sb.from('tables').insert({local_id:local,number:nt+1});
  if(error)fail(error);else load()};
 const addStaff=async()=>{
  if(!st.e.trim())return setErr('Escribe el email de la persona.');
  const {error}=await sb.rpc('add_staff',{p_local:local,p_email:st.e.trim().toLowerCase(),p_role:st.r});
  if(error)return fail(error);setSt({...st,e:''});setErr('');load()};
 const rmStaff=async u=>{
  if(!confirm('¿Quitar a esta persona del local?'))return;
  const {error}=await sb.rpc('remove_staff',{p_local:local,p_user:u});
  if(error)fail(error);else load()};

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
  <div className="card">
   <div className="add-dish-grid">
    <input placeholder="Nombre del plato" value={nw.n} onChange={e=>setNw({...nw,n:e.target.value})}/>
    <input placeholder="Precio (ej: 14500)" inputMode="decimal" value={nw.p} onChange={e=>setNw({...nw,p:e.target.value})}/>
    <button className="pri" onClick={add}>Agregar plato</button>
   </div>
  </div>
  <datalist id="cats">{[...new Set(items.map(x=>x.category).filter(Boolean))].map(c=><option key={c} value={c}/>)}</datalist>
  <div className="menu-grid">
   {items.map(i=><div className="card menu-card" key={i.id+':'+rev}>
    <div className="menu-photo-row">
     {i.image_path?<img className="thumb" src={photo(i.image_path)} alt=""/>:<span className="thumb-empty">Sin foto</span>}
     <div className="menu-photo-actions">
      <label className="chip file-chip">{i.image_path?'Cambiar foto':'Subir foto'}<input type="file" accept="image/*" style={{display:'none'}} onChange={e=>{setPhoto(i,e.target.files[0]);e.target.value=''}}/></label>
      {i.image_path&&<button className="ghost" onClick={()=>rmPhoto(i)}>Quitar</button>}
     </div>
    </div>
    <input defaultValue={i.name} onBlur={e=>upd(i.id,{name:e.target.value.trim()||i.name})}/>
    <input defaultValue={i.description} placeholder="Descripción corta" onBlur={e=>upd(i.id,{description:e.target.value.trim()})}/>
    <input defaultValue={i.category} list="cats" placeholder="Categoría (ej: Hamburguesas, Bebidas)" onBlur={e=>upd(i.id,{category:e.target.value.trim()})}/>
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
    <div className="menu-footer">
     <label className="check"><input type="checkbox" checked={i.available} onChange={e=>upd(i.id,{available:e.target.checked})}/> Disponible</label>
     <button className="ghost danger-text" onClick={()=>del(i)}>Eliminar</button>
    </div>
   </div>)}
  </div>

  <h2>Mesas</h2>
  <div className="card table-manage">
   <div><b>{nt} mesas</b><p className="mu" style={{margin:'2px 0 0'}}>Cada mesa tiene su QR para imprimir.</p></div>
   <button onClick={addTable}>+ Agregar mesa {nt+1}</button>
  </div>

  <h2>Personal</h2>
  <p className="mu">La persona primero debe crear su cuenta en /staff (botón "Crear cuenta"). Después la agregas aquí con su email.</p>
  <div className="staff-list">
   {staff.map(s=><div className="staff-row" key={s.user_id}>
    <div><b>{s.email}</b> <span className="chip">{ROLES[s.role]}</span></div>
    {s.user_id!==me&&<button className="ghost danger-text" onClick={()=>rmStaff(s.user_id)}>Quitar</button>}
   </div>)}
  </div>
  <div className="card add-staff">
   <input placeholder="Email de la persona" value={st.e} onChange={e=>setSt({...st,e:e.target.value})}/>
   <select value={st.r} onChange={e=>setSt({...st,r:e.target.value})}>
    {Object.entries(ROLES).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select>
   <button className="pri" onClick={addStaff}>Agregar al personal</button>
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
 </div>;
}
