import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHandler} from '../supabase/functions/workance-invite/index.ts';

const uuid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [team,invitation,actor,attempt,lease]=[1,2,3,4,5].map(uuid);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
function fixture(options={}) {
  const env={SUPABASE_URL:'https://db.invalid',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_new',
    RESEND_API_KEY:'test',WORKANCE_APP_URL:'https://workance.invalid/proyecto/',WORKANCE_INVITE_FROM:'Workance <equipo@workance.invalid>',...options.env};
  const trace=[];
  let state=options.state || 'unsent', preparedHash=options.savedHash ?? null;
  async function http(url,opts={}) {
    const body=opts.body?JSON.parse(opts.body):{}, name=new URL(url).pathname.split('/').at(-1);
    trace.push({name,body,opts});
    if(name==='user') {
      assert.equal(opts.headers.Authorization,'Bearer personal'); assert.equal(opts.headers.apikey,'anon');
      return json({id:actor,email_confirmed_at:options.unverified?null:'2026-12-01'});
    }
    if(name==='workance_teams') {
      assert.equal(opts.headers.Authorization,'Bearer personal');assert.equal(body.p_action,'invite');
      return options.denied?json({code:'42501',message:'Solo administradores.'},403):json({id:invitation});
    }
    if(name==='workance_invite_mail_claim') {
      assert.equal(opts.headers.apikey,'sb_secret_new');assert.equal(opts.headers.Authorization,undefined);
      assert.equal(body.p_actor,actor);assert.equal(body.p_invitation,invitation);assert.equal(body.p_team,team);
      if(options.denied)return json({code:'42501',message:'Solo administradores.'},403);
      if(state==='sent'&&!body.p_resend)return json({status:'sent',reused:true});
      if(state==='sending')return json({status:'sending'});
      state='sending';return json({status:'reserved',attempt,lease,activationHash:preparedHash,email:'integrante@empresa.invalid',teamName:'Tesorería\nRegional'});
    }
    if(name==='generate_link') {
      assert.equal(opts.headers.apikey,'sb_secret_new');assert.equal(opts.headers.Authorization,undefined);
      assert.deepEqual(body,{type:'invite',email:'integrante@empresa.invalid'});
      if(options.genFail)return json({error_code:'unexpected_failure'},503);
      return options.newAccount ? json({verification_type:'invite',hashed_token:'c'.repeat(64)}) : json({error_code:'email_exists'},422);
    }
    if(name==='workance_invite_mail_prepare') {
      assert.equal(opts.headers.apikey,'sb_secret_new'); assert.equal(body.p_attempt,attempt);assert.equal(body.p_lease,lease);
      preparedHash=body.p_hash;return json({status:'ready'});
    }
    if(name==='emails') {
      assert.equal(url,'https://api.resend.com/emails');assert.deepEqual(body.to,['integrante@empresa.invalid']);
      assert.equal(opts.headers['Idempotency-Key'],'workance-invite/'+attempt);
      assert.ok(body.text.includes('https://workance.invalid/proyecto/#'+(preparedHash?'activar='+preparedHash:'equipos')));assert.ok(!body.subject.includes('\n'));assert.ok(!body.text.includes('directorio'));
      if(options.drop)throw Error('Transporte');
      return options.reject?json({},403):json({id:'provider-id'});
    }
    assert.equal(name,'workance_invite_mail_finish');assert.equal(body.p_lease,lease);
    state=body.p_status;
    return json({status:state,sentAt:state==='sent'?'2026-12-02T10:00Z':null});
  }
  const handle=createHandler({env:name=>env[name],fetch:http});
  const invoke=async(args,token='Bearer personal')=>{
    const r=await handle(new Request('https://db.invalid/functions/v1/workance-invite',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:token},body:JSON.stringify(args)}));
    return {status:r.status,data:await r.json()};
  };
  return {invoke,trace};
}

test('Crear invita con la sesión del administrador y envía al correo confirmado por el servidor, una sola vez', async()=>{
  const {invoke,trace}=fixture();
  const res=await invoke({teamId:team,role:'member',email:'contacto@empresa.invalid'});
  assert.equal(res.status,200);assert.equal(res.data.invitationId,invitation);
  assert.deepEqual(trace.map(e=>e.name),['user','workance_teams','workance_invite_mail_claim','generate_link','workance_invite_mail_prepare','emails','workance_invite_mail_finish']);
  const next=await invoke({teamId:team,invitationId:invitation});
  assert.equal(next.data.reused,true);assert.equal(trace.filter(e=>e.name==='emails').length,1);
});
test('Una invitación de la versión anterior se puede enviar sin crear otra',async()=>{
  const {invoke,trace}=fixture();
  assert.equal((await invoke({teamId:team,invitationId:invitation,resend:true})).data.status,'sent');
  assert.ok(!trace.some(x=>x.name==='workance_teams'));
});
test('Un segundo despacho en curso informa 202 y no llama al proveedor',async()=>{
  const {invoke,trace}=fixture({state:'sending'});
  assert.equal((await invoke({teamId:team,invitationId:invitation})).status,202);
  assert.ok(!trace.some(x=>x.name==='emails'));
});
test('Un rechazo, un fallo de configuración y una respuesta perdida dejan estado recuperable y conservan la invitación',async()=>{
  for(const [options,expected,code] of [[{reject:true},'failed','MAIL_REJECTED'],[{env:{RESEND_API_KEY:''}},'failed','INVITE_SETUP'],[{drop:true},'unconfirmed','OUTCOME_UNKNOWN']]){
    const {invoke,trace}=fixture(options);
    const res=await invoke({teamId:team,role:'member',email:'persona@ejemplo.invalid'});
    assert.equal(res.status,503);assert.equal(res.data.invitationId,invitation);assert.equal(res.data.code,code);
    assert.equal(trace.at(-1).body.p_status,expected);
  }
});
test('Verifica la cuenta y la pertenencia antes de enviar; destinatario y enlace del reenvío son datos del servidor',async()=>{
  const unverified=fixture({unverified:true});
  assert.equal((await unverified.invoke({teamId:team,invitationId:invitation})).status,403);assert.equal(unverified.trace.length,1);
  const denied=fixture({denied:true});
  assert.equal((await denied.invoke({teamId:team,invitationId:invitation})).status,403);assert.ok(!denied.trace.some(x=>x.name==='emails'));
  const input=fixture();
  for(const key of ['email','redirect','from','role']) assert.equal((await input.invoke({teamId:team,invitationId:invitation,[key]:'override'})).status,400);
  assert.equal(input.trace.length,0);
});
test('El editor de Supabase usa la misma función que la CLI',()=>{
  assert.deepEqual(readFileSync(new URL('../instalacion/workance-invite/index.ts',import.meta.url)),
    readFileSync(new URL('../supabase/functions/workance-invite/index.ts',import.meta.url)));
});

test('Una cuenta nueva recibe el enlace de activación solo en el correo destinado a ella; una respuesta ambigua conserva el enlace',async()=>{
  const options={newAccount:true,drop:true}, {invoke,trace}=fixture(options);
  const args={teamId:team,invitationId:invitation,resend:true};
  const first=await invoke(args);
  assert.equal(first.data.code,'OUTCOME_UNKNOWN');
  options.drop=false;
  const second=await invoke(args);
  assert.equal(second.status,200);
  assert.equal(trace.filter(e=>e.name==='generate_link').length,1);
  const deliveries=trace.filter(e=>e.name==='emails');
  assert.equal(JSON.stringify(deliveries[0].body),JSON.stringify(deliveries[1].body));
  assert.match(deliveries[1].body.text,/#activar=c{64}/);
  assert.doesNotMatch(JSON.stringify([first.data,second.data]),/c{64}/);
});
test('Si Auth falla al preparar un alta no envía un enlace inútil de login',async()=>{
  const {invoke,trace}=fixture({genFail:true});
  assert.equal((await invoke({teamId:team,invitationId:invitation,resend:true})).data.code,'INVITE_AUTH');
  assert.ok(!trace.some(e=>e.name==='emails'));
  assert.equal(trace.at(-1).body.p_status,'failed');
});
