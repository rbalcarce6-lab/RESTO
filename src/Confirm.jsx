import {useCallback,useEffect,useRef,useState} from 'react';

export function useConfirm(){
 const [req,setReq]=useState(null);
 const resolveRef=useRef(null);
 const ask=opts=>new Promise(resolve=>{resolveRef.current=resolve;setReq(opts)});
 const close=useCallback(ok=>{const r=resolveRef.current;resolveRef.current=null;setReq(null);if(r)r(!!ok)},[]);
 return {ask,dialog:{req,onClose:close}};
}

const WARN_ICON=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 2.4 17.1A2 2 0 0 0 4.1 20h15.8a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>;

export function Confirm({req,onClose}){
 const cancelRef=useRef(null),boxRef=useRef(null),closeRef=useRef(onClose);
 closeRef.current=onClose;
 useEffect(()=>{
  if(!req)return;
  const prev=document.activeElement;
  cancelRef.current?.focus();
  const onKey=e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRef.current(false)}
   else if(e.key==='Tab'){
    const btns=boxRef.current?.querySelectorAll('button');
    if(!btns||!btns.length)return;
    const first=btns[0],last=btns[btns.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
   }
  };
  document.addEventListener('keydown',onKey,true);
  return()=>{document.removeEventListener('keydown',onKey,true);if(prev&&document.contains(prev)&&prev.focus)prev.focus()};
 },[req]);
 if(!req)return null;
 const {eyebrow='Confirmar',title,message,confirmLabel='Confirmar',cancelLabel='Cancelar',tone='danger'}=req;
 return <div className="cf-modal" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeRef.current(false)}}>
  <div className="cf-box" ref={boxRef} role="alertdialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby={message?'cf-msg':undefined}>
   <div className="cf-head">
    <span className={`cf-ic ${tone}`} aria-hidden="true">{WARN_ICON}</span>
    <div><span className="overline">{eyebrow}</span><h2 id="cf-title">{title}</h2></div>
   </div>
   {message&&<p className="cf-msg" id="cf-msg">{message}</p>}
   <div className="cf-actions">
    <button type="button" className="ghost" ref={cancelRef} onClick={()=>closeRef.current(false)}>{cancelLabel}</button>
    <button type="button" className={`cf-ok ${tone}`} onClick={()=>closeRef.current(true)}>{confirmLabel}</button>
   </div>
  </div>
 </div>;
}
