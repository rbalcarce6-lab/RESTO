import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import os from 'node:os';

// IP de la red local para que los QR funcionen en el celular durante el desarrollo.
function lanHost(){
 const all=[];
 for(const list of Object.values(os.networkInterfaces()))for(const n of list||[]){
  if(n.family!=='IPv4'||n.internal||n.address.startsWith('169.254.'))continue;
  all.push(n.address);
 }
 return all.find(a=>/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a))||all[0]||'';
}

export default defineConfig(({command,mode})=>{
 const env=loadEnv(mode,process.cwd(),'');
 const publicUrl=(env.VITE_PUBLIC_URL||'').trim().replace(/\/+$/,'');
 return {
  plugins:[react()],
  server:{host:true},
  define:{
   __PUBLIC_ORIGIN__:JSON.stringify(publicUrl),
   __LAN_HOST__:JSON.stringify(command==='serve'?lanHost():''),
  },
 };
});
