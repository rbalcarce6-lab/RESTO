import {sb} from './supabase.js';
// URL pública de una foto guardada en el bucket "menu-photos"
export const photo=p=>p?sb.storage.from('menu-photos').getPublicUrl(p).data.publicUrl:'';
