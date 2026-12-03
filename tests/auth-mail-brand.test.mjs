import test from 'node:test';
import assert from 'node:assert/strict';
import mail from '../instalacion/correos-auth/plantillas.js';
import {applyAuthMail} from '../instalacion/correos-auth/aplicar.mjs';
import {deliveryBody} from '../supabase/functions/workance-invite/index.ts';

test('La invitación usa una portada compacta y conserva su acción según la cuenta en texto y HTML',()=>{
  const account='persona+prueba@example.test',url='https://example.test/#activar=prueba';
  for (const onboarding of [true,false]) {
    const result=deliveryBody('Workance',account,'Equipo <A>\nFinanzas',url,onboarding);
    assert.ok(!result.subject.includes('\n'));
    assert.ok(result.html.includes('Equipo &lt;A&gt; Finanzas'));
    assert.ok(!result.html.includes('Equipo <A>'));
    for(const value of [result.text,result.html]) {
      for(const name of ['Actividades','Notas','Calendario',account,'Mis equipos',url]) assert.ok(value.includes(name));
      assert.match(value,onboarding ? /Crea una contraseña/ : /Inicia sesión/);
    }
    assert.ok(result.attachments.every(file=>result.html.includes('cid:'+file.content_id)));
    assert.ok(result.html.includes('Ver invitación'));
    assert.ok(result.html.includes('padding-bottom:12px'));
  }
});

test('Cada una de las trece plantillas de Auth conserva los datos documentados y la acción esperada',()=>{
  const controls={
    confirmation:['ConfirmationURL'],recovery:['ConfirmationURL'],invite:['SiteURL','TokenHash'],
    magic_link:['ConfirmationURL'],email_change:['ConfirmationURL','NewEmail'],reauthentication:['Token'],
    password_changed_notification:[],email_changed_notification:['OldEmail','Email'],phone_changed_notification:['OldPhone','Phone'],
    identity_linked_notification:['Provider'],identity_unlinked_notification:['Provider'],
    mfa_factor_enrolled_notification:['FactorType'],mfa_factor_unenrolled_notification:['FactorType']
  };
  const settings=mail.settings();
  assert.deepEqual(Object.keys(controls).sort(),mail.templates.map(template=>template.key).sort());
  assert.equal(Object.keys(settings).length,26);
  for(const template of mail.templates) {
    const html=settings['mailer_templates_'+template.key+'_content'];
    assert.equal(settings['mailer_subjects_'+template.key],template.subject);
    assert.ok(html.includes('Workance') && html.includes('lang="es"'));
    assert.deepEqual([...new Set([...html.matchAll(/\{\{\s*\.(\w+)\s*\}\}/g)].map(m=>m[1]))].sort(),controls[template.key].sort());
    assert.equal((html.match(/<a href=/g)||[]).length,template.action?1:0);
    assert.doesNotMatch(html,/<(script|img|iframe)\b/);
  }
  assert.ok(settings.mailer_templates_invite_content.includes('href="{{ .SiteURL }}#activar={{ .TokenHash }}"'));
});

test('Comparar y aplicar solo la diferencia de marca, con lectura posterior sin tocar SMTP o interruptores',async()=>{
  const project='a'.repeat(20),token='local-token',state={...mail.settings(),mailer_subjects_confirmation:'anterior',smtp_host:'smtp.existente',mailer_notifications_password_changed_enabled:false};
  const calls=[];
  async function http(url,options) {
    assert.equal(url,'https://api.supabase.com/v1/projects/'+project+'/config/auth');
    assert.equal(options.headers.Authorization,'Bearer '+token);
    calls.push(options.method);
    if(options.method==='PATCH') {
      const update=JSON.parse(options.body);
      assert.deepEqual(Object.keys(update),['mailer_subjects_confirmation']);
      Object.assign(state,update);
    }
    return Response.json(state);
  }
  assert.deepEqual(await applyAuthMail({project,token,http}),{changed:1,applied:false});
  assert.deepEqual(calls,['GET']);
  assert.deepEqual(await applyAuthMail({project,token,http,apply:true}),{changed:1,applied:true});
  assert.deepEqual(calls,['GET','GET','PATCH','GET']);
  assert.deepEqual(await applyAuthMail({project,token,http,apply:true}),{changed:0,applied:false});
  assert.equal(calls.at(-1),'GET');assert.equal(state.smtp_host,'smtp.existente');assert.equal(state.mailer_notifications_password_changed_enabled,false);
});

test('El instalador informa cuando una modificación no quedó guardada',async()=>{
  const http=async()=>Response.json({});
  await assert.rejects(applyAuthMail({project:'a'.repeat(20),token:'local',http,apply:true}),/comprobación posterior/);
});
