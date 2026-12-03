// Administración local de plantillas de Auth. Sin dependencias ni envío de mensajes.
import {pathToFileURL} from 'node:url';
import mail from './plantillas.js';

export async function applyAuthMail({project, token, apply=false, http=fetch}) {
  if (!/^[a-z0-9]{20}$/.test(project || '')) throw new Error('Indica la referencia del proyecto de Supabase (20 caracteres).');
  if (!token) throw new Error('Configura SUPABASE_ACCESS_TOKEN en tu terminal.');
  const endpoint = 'https://api.supabase.com/v1/projects/'+project+'/config/auth';
  const headers = {Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function request(method,body) {
    const response = await http(endpoint, {method,headers,redirect:'error',signal:AbortSignal.timeout(20000),body:body&&JSON.stringify(body)});
    if (!response.ok) throw new Error('La API de Supabase respondió HTTP '+response.status+'. Revisa el proyecto y el permiso de administración de Auth.');
    if (method==='GET') return response.json();
  }
  const desired = mail.settings();
  const diff = config=>Object.entries(desired).filter(([key,value])=>config[key]!==value);
  const changed = diff(await request('GET'));
  if (!changed.length || !apply) return {changed:changed.length,applied:false};
  await request('PATCH', Object.fromEntries(changed));
  if (diff(await request('GET')).length) throw new Error('Supabase recibió el cambio pero la comprobación posterior aún difiere. Vuelve a ejecutar la comparación.');
  return {changed:changed.length,applied:true};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [project,...flags]=process.argv.slice(2);
  try {
    if(flags.length>1 || (flags[0] && flags[0]!=='--aplicar')) throw new Error('Uso: node aplicar.mjs REFERENCIA_PROYECTO [--aplicar]');
    const {changed,applied}=await applyAuthMail({project,token:process.env.SUPABASE_ACCESS_TOKEN,apply:flags[0]==='--aplicar'});
    console.log(applied?'Diseño actualizado y verificado en Supabase.':changed?'Comparación finalizada. Asuntos o cuerpos pendientes: '+changed+'. Usa --aplicar para actualizarlos.':'Todas las plantillas coinciden.');
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
