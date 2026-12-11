// URL base para los QR. En desarrollo reemplaza localhost por la IP de la red
// para que el celular pueda abrir la carta. En producción usa el dominio real.
export function publicOrigin(){
 const cfg=typeof __PUBLIC_ORIGIN__==='string'?__PUBLIC_ORIGIN__:'';
 if(cfg)return cfg;
 const host=location.hostname;
 const lan=typeof __LAN_HOST__==='string'?__LAN_HOST__:'';
 if(lan&&(host==='localhost'||host==='127.0.0.1'||host==='::1'||host==='[::1]')){
  return `${location.protocol}//${lan}${location.port?':'+location.port:''}`;
 }
 return location.origin;
}

export function isLocalUrl(url){
 try{const h=new URL(url).hostname;return h==='localhost'||h==='127.0.0.1'||h==='::1'||h==='[::1]'}
 catch{return false}
}

export const tableUrl=(slug,number)=>`${publicOrigin()}/m/${slug}/${number}`;
