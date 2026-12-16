import {useEffect,useState} from 'react';
import {sb} from './supabase.js';

const LOCK_ICON=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1.3" fill="currentColor" stroke="none"/></svg>;

const onlyDigits=v=>String(v||'').replace(/\D/g,'').slice(0,6);
const validPin=v=>/^\d{4,6}$/.test(v);
const accountLabel=email=>{
 const e=String(email||'');
 return e.endsWith('@staff.irnnova.store')?`Usuario: ${e.split('@')[0]}`:`Cuenta: ${e}`;
};

const rpcMsg=e=>{
 const m=e?.message||'';
 if(m==='pin_invalido')return 'El PIN debe tener entre 4 y 6 números.';
 if(m==='pin_existente')return 'Ya tenías un PIN creado.';
 if(m==='no_autorizado')return 'Solo el dueño puede configurar el PIN.';
 if(m==='no_autenticado')return 'Tu sesión expiró. Volvé a iniciar sesión.';
 return 'No se pudo guardar. Revisá la conexión e intentá de nuevo.';
};

const stateMsg=data=>{
 if(!data)return 'No se pudo verificar el PIN. Intentá de nuevo.';
 if(data.error==='pin_incorrecto')return data.attempts_left===1?'PIN incorrecto. Te queda 1 intento.':`PIN incorrecto. Te quedan ${data.attempts_left} intentos.`;
 if(data.error==='pin_bloqueado')return `Demasiados intentos. Esperá ${data.retry_after} s para volver a probar.`;
 if(data.error==='pin_no_configurado')return 'Todavía no creaste tu PIN.';
 if(data.error==='contrasena_incorrecta')return 'La contraseña de la cuenta no es correcta.';
 return 'No se pudo verificar el PIN. Intentá de nuevo.';
};

export default function OwnerGate({user,children,onUnlockChange=()=>{}}){
 const [phase,setPhase]=useState('loading');
 const [pin,setPin]=useState(''),[pin2,setPin2]=useState(''),[pw,setPw]=useState('');
 const [err,setErr]=useState(''),[busy,setBusy]=useState(false),[lock,setLock]=useState(0);

 useEffect(()=>{
  onUnlockChange(phase==='unlocked');
  return()=>onUnlockChange(false);
 },[phase,onUnlockChange]);

 const loadState=async()=>{
  setPhase('loading');setErr('');
  const {data,error}=await sb.rpc('owner_pin_state');
  if(error){setPhase('error');return}
  setLock(Math.max(0,Number(data?.retry_after)||0));
  setPhase(data?.has_pin?'enter':'setup');
 };
 useEffect(()=>{loadState()},[]);
 useEffect(()=>{if(lock<=0)return;const t=setTimeout(()=>setLock(s=>Math.max(0,s-1)),1000);return()=>clearTimeout(t)},[lock]);

 const blocked=lock>0||busy;

 const saveSetup=async e=>{
  e.preventDefault();setErr('');
  if(!validPin(pin))return setErr('El PIN debe tener entre 4 y 6 números.');
  if(pin!==pin2)return setErr('Los PIN no coinciden.');
  setBusy(true);
  const {error}=await sb.rpc('create_owner_pin',{p_pin:pin});
  setBusy(false);
  if(error){
   if(error.message==='pin_existente'){setPin('');setPin2('');await loadState();return setErr('Ya tenías un PIN creado. Ingresalo para entrar.')}
   return setErr(rpcMsg(error));
  }
  setPin('');setPin2('');
  setPhase('unlocked');
 };

 const verify=async e=>{
  e.preventDefault();setErr('');
  if(lock>0)return;
  if(!validPin(pin))return setErr('Ingresá tu PIN de 4 a 6 números.');
  setBusy(true);
  const {data,error}=await sb.rpc('verify_owner_pin',{p_pin:pin});
  setBusy(false);
  if(error)return setErr(rpcMsg(error));
  setPin('');
  if(data?.ok){setLock(0);setErr('');setPhase('unlocked');return}
  if(data?.error==='pin_bloqueado'){setLock(Math.max(1,Number(data.retry_after)||60));setErr('');return}
  if(data?.error==='pin_no_configurado'){setPhase('setup');setErr('');return}
  setErr(stateMsg(data));
 };

 const saveReset=async e=>{
  e.preventDefault();setErr('');
  if(!pw)return setErr('Escribí la contraseña de tu cuenta.');
  if(!validPin(pin))return setErr('El PIN nuevo debe tener entre 4 y 6 números.');
  if(pin!==pin2)return setErr('Los PIN no coinciden.');
  setBusy(true);
  const {data,error}=await sb.rpc('reset_owner_pin',{p_password:pw,p_new:pin});
  setBusy(false);
  if(error)return setErr(rpcMsg(error));
  if(!data?.ok)return setErr(stateMsg(data));
  setPw('');setPin('');setPin2('');setLock(0);setErr('');
  setPhase('unlocked');
 };

 const go=p=>{setErr('');setPin('');setPin2('');setPw('');setPhase(p)};

 if(phase==='unlocked')return children;

 const field=(label,val,onChange,autoFocus=false)=>{
  const id='pin-f-'+label.replace(/\s+/g,'-').toLowerCase();
  return <label className="field" htmlFor={id}><span>{label}</span>
   <input id={id} className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={6} value={val} placeholder="••••" disabled={busy} autoFocus={autoFocus} onChange={e=>onChange(onlyDigits(e.target.value))}/>
  </label>;
 };

 let title='',sub='',body=null;
 if(phase==='loading'){title='Panel del dueño';sub='Comprobando seguridad…'}
 else if(phase==='error'){title='Panel del dueño';sub='';body=<div className="stack"><p className="err" role="alert">No pudimos comprobar el PIN. Revisá tu conexión e intentá de nuevo.</p><button className="big" onClick={loadState}>Reintentar</button></div>}
 else if(phase==='setup'){
  title='Creá tu PIN de dueño';
  sub='Cada vez que abras la pestaña Dueño te vamos a pedir un PIN de 4 a 6 números. Así protegés la administración si el dispositivo queda en manos del equipo.';
  body=<form className="stack" onSubmit={saveSetup} noValidate>
   {field('PIN nuevo',pin,setPin,true)}
   {field('Repetir PIN',pin2,setPin2)}
   {err&&<p className="err" role="alert">{err}</p>}
   <button className="big" type="submit" disabled={busy}>{busy?'Guardando…':'Guardar PIN y entrar'}</button>
   <p className="mu pin-note">¿Lo olvidaste? Podés restablecerlo con la contraseña de tu cuenta.</p>
  </form>;
 }else if(phase==='enter'){
  title='Panel del dueño';
  sub='Ingresá tu PIN para continuar. Se vuelve a pedir cada vez que salís de la pestaña Dueño o recargás la página.';
  body=<>
   <form className="stack" onSubmit={verify} noValidate>
    {field('PIN',pin,setPin,true)}
    {lock>0?<p className="err" role="alert">Demasiados intentos. Esperá {lock} s para volver a probar.</p>:err&&<p className="err" role="alert">{err}</p>}
    <button className="big" type="submit" disabled={blocked}>{busy?'Verificando…':lock>0?`Esperá ${lock} s`:'Entrar'}</button>
   </form>
   <div className="pin-links">
    <button type="button" className="ghost" onClick={()=>go('forgot')}>Olvidé mi PIN</button>
   </div>
  </>;
 }else if(phase==='forgot'){
  title='Restablecer PIN';
  sub='Confirmá la contraseña de tu cuenta y elegí un PIN nuevo de 4 a 6 números.';
  body=<form className="stack" onSubmit={saveReset} noValidate>
   <label className="field"><span>Contraseña de la cuenta</span>
    <input type="password" autoComplete="current-password" placeholder="Tu contraseña" value={pw} onChange={e=>setPw(e.target.value)} disabled={busy} autoFocus/>
   </label>
   {field('PIN nuevo',pin,setPin)}
   {field('Repetir PIN',pin2,setPin2)}
   {err&&<p className="err" role="alert">{err}</p>}
   <button className="big" type="submit" disabled={busy}>{busy?'Guardando…':'Restablecer PIN y entrar'}</button>
   <button type="button" className="ghost" onClick={()=>go('enter')}>Volver</button>
  </form>;
 }

 return <div className="pin-wrap">
  <div className="pin-card">
   <span className="pin-ic" aria-hidden="true">{LOCK_ICON}</span>
   <span className="overline">Seguridad</span>
   <h1>{title}</h1>
   {sub&&<p className="mu pin-sub">{sub}</p>}
   {body}
   {user?.email&&phase!=='error'&&<p className="mu pin-user">{accountLabel(user.email)}</p>}
  </div>
 </div>;
}
