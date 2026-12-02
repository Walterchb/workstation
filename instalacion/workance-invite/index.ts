// Workance · envío de invitaciones a equipos con el destinatario resuelto en el servidor.
type Env=(name:string)=>string|undefined;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info',
  'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8'};
const reply=(status:number,data:object)=>new Response(JSON.stringify(data),{status,headers});
class Problem extends Error {
  status:number; code:string;
  constructor(status:number,code:string,message:string) { super(message);this.status=status;this.code=code; }
}
const invalid=()=>new Problem(400,'INPUT','Revisa el equipo, destinatario y rol de la invitación.');
const setup=()=>new Problem(503,'INVITE_SETUP','Revisa la instalación de workance-invite, la migración de invitaciones y los secretos del correo en Supabase.');
const safeJson=async(res:Response)=>{try{return await res.json();}catch{return null;}};

function keyFor(get:Env,privileged:boolean) {
  const list=privileged?'SUPABASE_SECRET_KEYS':'SUPABASE_PUBLISHABLE_KEYS';
  let byName:Record<string,string>={};
  try {byName=JSON.parse(get(list)||'{}') || {};} catch { /* También se pueden usar las claves individuales. */ }
  return (privileged?get('SUPABASE_SERVICE_ROLE_KEY'):get('SUPABASE_ANON_KEY')) ||
    byName.default || Object.values(byName).find(v=>typeof v==='string'&&v.trim()) || '';
}

function appLink(get:Env) {
  try {
    const url=new URL(get('WORKANCE_APP_URL') || '');
    if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash)throw setup();
    url.hash='equipos';
    return url.href;
  } catch {throw setup();}
}

function deliveryBody(from:string,to:string,team:string,href:string) {
  const clean=team.replace(/[\x00-\x1f\x7f]+/g,' ').trim().slice(0,120);
  return {from,to:[to],subject:'Invitación al equipo '+clean+' en Workance',
    text:'Te invitaron a '+clean+' en Workance.\n\nAbre este enlace e ingresa con '+to+'. En Equipo → Mis equipos encontrarás la invitación para aceptarla o rechazarla.\n\n'+href};
}

async function payload(req:Request) {
  if(!req.headers.get('Content-Type')?.toLowerCase().startsWith('application/json') ||
      Number(req.headers.get('Content-Length'))>4096)throw invalid();
  const txt=await req.text(); if(txt.length>4096)throw invalid();
  let value;
  try {value=JSON.parse(txt);} catch {throw invalid();}
  if(!value || typeof value!=='object' || !uuid.test(value.teamId) || (value.operationId && !uuid.test(value.operationId)))throw invalid();
  if(value.invitationId!==undefined) {
    if(!uuid.test(value.invitationId) || (value.resend!==undefined && typeof value.resend!=='boolean') ||
        Object.keys(value).some(k=>!['teamId','invitationId','resend','operationId'].includes(k))) throw invalid();
  } else if(Object.keys(value).some(k=>!['teamId','email','role','displayName','operationId'].includes(k)) ||
      typeof value.email!=='string' || value.email.length>254 || !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(value.email.trim()) ||
      !['member','admin'].includes(value.role) ||
      (value.displayName!==undefined && (typeof value.displayName!=='string' || value.displayName.length>120))) throw invalid();
  return value;
}

export function createHandler(options:{env?:Env,fetch?:typeof fetch}={}) {
  const get=options.env || ((name:string)=>Deno.env.get(name));
  const http=options.fetch || fetch;
  return async(req:Request)=>{
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')return reply(405,{code:'METHOD',message:'Usa POST para esta operación.'});
    let invitationId:string|undefined;
    try {
      const args=await payload(req);
      const token=req.headers.get('Authorization');
      if(!token || !/^Bearer \S+$/i.test(token))throw new Problem(401,'AUTH','Inicia sesión para enviar la invitación.');
      const base=(get('SUPABASE_URL') || '').trim().replace(/\/+$/,'');
      const pub=keyFor(get,false), service=keyFor(get,true);
      if(!base||!pub||!service)throw setup();
      const userHeaders={apikey:pub,Authorization:token,'Content-Type':'application/json'};
      const serviceHeaders:Record<string,string>={apikey:service,'Content-Type':'application/json'};
      if(!service.startsWith('sb_secret_'))serviceHeaders.Authorization='Bearer '+service;

      const userRes=await http(base+'/auth/v1/user',{headers:userHeaders,redirect:'error',signal:AbortSignal.timeout(8000)});
      if(!userRes.ok)throw new Problem(userRes.status>=500?503:401,'AUTH','No se pudo verificar la sesión de Workance.');
      const user=await safeJson(userRes);
      if(!uuid.test(user?.id)||!user.email_confirmed_at)throw new Problem(403,'ACCESS','Inicia sesión con una cuenta de correo verificada.');

      async function rpc(name:string,data:object,privileged:boolean) {
        const res=await http(base+'/rest/v1/rpc/'+name,{method:'POST',headers:privileged?serviceHeaders:userHeaders,
          body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(10000)});
        const result=await safeJson(res);
        if(res.ok && result) return result;
        if(result?.code==='PGRST202')throw setup();
        const status=result?.code==='42501'?403:res.status;
        const messages:Record<number,string>={400:'Revisa los datos de la invitación.',401:'Vuelve a iniciar sesión.',
          403:'Solo los administradores del equipo pueden enviar invitaciones.',404:'La invitación ya no está pendiente.',
          409:'Actualiza la lista de invitaciones y revisa su estado.',429:'Espera antes de reenviar el correo.'};
        const known=['42501','22023','PT404','PT409','PT429'].includes(result?.code);
        throw new Problem(status>=400&&status<500?status:503,'INVITE_DATABASE',
          known && typeof result.message==='string'?result.message.slice(0,180):messages[status]||'No se pudo confirmar el estado del envío en Workance.');
      }
      if(!args.invitationId) {
        const created=await rpc('workance_teams',{p_action:'invite',p_args:args},false);
        if(!uuid.test(created.id))throw setup();
        invitationId=created.id;
      } else invitationId=args.invitationId;

      const claim=await rpc('workance_invite_mail_claim',{p_actor:user.id,p_team:args.teamId,p_invitation:invitationId,p_resend:args.resend===true},true);
      if(claim.status==='sent')return reply(200,{status:'sent',invitationId,sentAt:claim.sentAt,reused:true});
      if(claim.status==='sending')return reply(202,{status:'sending',invitationId});
      if(claim.status!=='reserved'||!uuid.test(claim.attempt)||!uuid.test(claim.lease)||typeof claim.email!=='string'||typeof claim.teamName!=='string')throw setup();

      const finish=(status:string,providerId:string|null)=>rpc('workance_invite_mail_finish',{
        p_invitation:invitationId,p_attempt:claim.attempt,p_lease:claim.lease,p_status:status,p_provider_id:providerId},true);
      let response:Response;
      try {
        const apiKey=get('RESEND_API_KEY'),from=get('WORKANCE_INVITE_FROM')?.trim(),link=appLink(get);
        if(!apiKey||!from||/[\r\n]/.test(from))throw setup();
        response=await http('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,
          'Content-Type':'application/json','Idempotency-Key':'workance-invite/'+claim.attempt},
          body:JSON.stringify(deliveryBody(from,claim.email,claim.teamName,link)),redirect:'error',signal:AbortSignal.timeout(12000)});
      } catch(error) {
        const known=error instanceof Problem;
        await finish(known?'failed':'unconfirmed',null);
        if(known)throw error;
        throw new Problem(503,'OUTCOME_UNKNOWN','La invitación está pendiente. El proveedor todavía no confirmó el envío.');
      }
      const result=await safeJson(response);
      if(!response.ok || typeof result?.id!=='string' || !result.id) {
        const ambiguous=response.status>=500 || response.status===409 || response.ok;
        await finish(ambiguous?'unconfirmed':'failed',null);
        throw new Problem(503,ambiguous?'OUTCOME_UNKNOWN':'MAIL_REJECTED',ambiguous
          ?'La invitación está pendiente. El proveedor todavía no confirmó el envío.'
          :'El proveedor rechazó el correo. Revisa el remitente verificado, la clave de Resend y sus límites antes de reintentar.');
      }
      const saved=await finish('sent',result.id);
      if(saved.status!=='sent')throw new Problem(409,'INVITE_CHANGED','La invitación cambió durante el envío. Actualiza la lista.');
      return reply(200,{status:'sent',invitationId,sentAt:saved.sentAt});
    } catch(error) {
      const problem=error instanceof Problem?error:new Problem(503,'INVITE_NETWORK','No se pudo confirmar el envío. Revisa el estado de la invitación.');
      return reply(problem.status,{code:problem.code,message:problem.message,...(invitationId?{invitationId}:{})});
    }
  };
}
if(typeof Deno!=='undefined')Deno.serve(createHandler());
