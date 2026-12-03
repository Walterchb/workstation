// Se usa tanto en la guía sin conexión como en el instalador por la API de Supabase.
(function () {
  'use strict';

  const access = [
    {key:'confirmation', menu:'Confirm sign up', label:'Creación de cuenta', subject:'Confirma tu correo en Workance',
      title:'Confirma tu dirección de correo', message:'Confirma que esta dirección es tuya para completar el registro de tu cuenta en Workance.',
      action:'Confirmar correo', tip:'Si no iniciaste el registro, puedes ignorar este mensaje.'},
    {key:'recovery', menu:'Reset password', label:'Recuperación de contraseña', subject:'Restablece tu contraseña de Workance',
      title:'Elige una nueva contraseña', message:'Recibimos una solicitud para restablecer tu contraseña. Abre el enlace y elige una nueva para volver a ingresar a tu estación de trabajo.',
      action:'Restablecer contraseña', tip:'Si no solicitaste el cambio, puedes ignorar este correo. Tu contraseña actual sigue vigente hasta que completes el proceso.'},
    {key:'invite', menu:'Invite user', label:'Invitación de cuenta', subject:'Te invitaron a crear tu cuenta de Workance',
      title:'Tu invitación a Workance', message:'Recibiste una invitación para crear tu cuenta con esta dirección de correo. Abre el enlace para activar tu acceso.',
      action:'Activar mi cuenta', href:'{{ .SiteURL }}#activar={{ .TokenHash }}', tip:'Si no reconoces la invitación, puedes ignorar este mensaje.'},
    {key:'magic_link', menu:'Magic link', label:'Enlace de acceso', subject:'Tu enlace de acceso a Workance',
      title:'Ingresa a tu cuenta', message:'Solicitaste un enlace para iniciar sesión en Workance. Puedes usarlo una sola vez.',
      action:'Iniciar sesión', tip:'Si no solicitaste este enlace, puedes ignorar el mensaje. Evita compartirlo con otras personas.'},
    {key:'email_change', menu:'Change email address', label:'Confirmación de cambio de correo', subject:'Confirma el cambio de correo en Workance',
      title:'Confirma el cambio de correo', message:'Se solicitó usar <strong>{{ .NewEmail }}</strong> como nuevo correo de tu cuenta. Continúa si reconoces esta solicitud.',
      action:'Confirmar cambio', tip:'Si no solicitaste cambiar tu dirección, conserva tu acceso actual y comunícate con quien administra tu cuenta.'},
    {key:'reauthentication', menu:'Reauthentication', label:'Código de verificación', subject:'Tu código de verificación de Workance',
      title:'Verifica tu identidad', message:'Escribe este código en la pantalla que te lo solicitó para continuar con el cambio en tu cuenta.',
      code:true, tip:'El código es de un solo uso. Si no iniciaste el cambio, ignora este correo y evita compartir el código.'}
  ];

  const security = [
    {key:'password_changed_notification', menu:'Password changed', label:'Contraseña actualizada', subject:'Cambió tu contraseña de Workance',
      title:'Tu contraseña cambió', message:'Se actualizó la contraseña de tu cuenta de Workance.'},
    {key:'email_changed_notification', menu:'Email address changed', label:'Correo actualizado', subject:'Cambió el correo de tu cuenta de Workance',
      title:'Tu correo cambió', message:'La dirección de tu cuenta de Workance cambió de <strong>{{ .OldEmail }}</strong> a <strong>{{ .Email }}</strong>.'},
    {key:'phone_changed_notification', menu:'Phone number changed', label:'Teléfono actualizado', subject:'Cambió el teléfono de tu cuenta de Workance',
      title:'Tu número de teléfono cambió', message:'El teléfono de tu cuenta cambió de <strong>{{ .OldPhone }}</strong> a <strong>{{ .Phone }}</strong>.'},
    {key:'identity_linked_notification', menu:'Sign-in method linked', label:'Método de acceso vinculado', subject:'Se vinculó un acceso a tu cuenta de Workance',
      title:'Nuevo método de acceso', message:'Ahora <strong>{{ .Provider }}</strong> está vinculado a tu cuenta de Workance como método de inicio de sesión.'},
    {key:'identity_unlinked_notification', menu:'Sign-in method removed', label:'Método de acceso desvinculado', subject:'Se desvinculó un acceso de tu cuenta de Workance',
      title:'Se eliminó un método de acceso', message:'Se desvinculó <strong>{{ .Provider }}</strong> como método de inicio de sesión de tu cuenta.'},
    {key:'mfa_factor_enrolled_notification', menu:'Verification method added', label:'Verificación agregada', subject:'Se agregó una verificación a tu cuenta de Workance',
      title:'Nuevo método de verificación', message:'Se agregó el método <strong>{{ .FactorType }}</strong> a la verificación de tu cuenta de Workance.'},
    {key:'mfa_factor_unenrolled_notification', menu:'Verification method removed', label:'Verificación retirada', subject:'Se retiró una verificación de tu cuenta de Workance',
      title:'Se retiró un método de verificación', message:'Se retiró el método <strong>{{ .FactorType }}</strong> de la verificación de tu cuenta de Workance.'}
  ].map(template=>({...template,security:true,tip:'Si reconoces el cambio, ya está todo listo. Si no lo hiciste tú, abre Workance directamente y comunícate con quien administra tu cuenta.'}));

  const templates = [...access, ...security];

  function html(template) {
    let control = '';
    if (template.action) {
      control = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px"><tr>
<td bgcolor="#00756d" style="border-radius:5px;mso-padding-alt:13px 22px"><a href="${template.href || '{{ .ConfirmationURL }}'}" style="display:inline-block;padding:12px 21px;background-color:#00756d;border:1px solid #00756d;border-radius:5px;color:#ffffff;font-size:15px;line-height:20px;font-weight:700;text-decoration:none;mso-padding-alt:0">${template.action}</a></td></tr></table>`;
    } else if (template.code) {
      control = '<div style="margin-top:20px;padding:12px 18px;background-color:#edf5f4;border-left:3px solid #117b75;color:#174c4d;letter-spacing:5px;font-family:Consolas,monospace;font-size:26px;line-height:34px;font-weight:bold">{{ .Token }}</div>';
    }
    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${template.subject}</title></head>
<body style="margin:0;background-color:#f2f5f6;color:#203d49;font-family:'Segoe UI',Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f2f5f6"><tr><td align="center" style="padding:24px 10px">
<!--[if mso]><table role="presentation" width="552" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:552px;table-layout:fixed;border-radius:5px;border:1px solid #d8e2e5;font-family:'Segoe UI',Arial,sans-serif;text-align:left">
<tr><td bgcolor="#142f38" style="padding:17px 24px;border-radius:4px 4px 0 0;background-color:#142f38;background-image:linear-gradient(110deg,#1b2027,#17484b)">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:21px;line-height:26px;font-weight:bold;letter-spacing:-0.7px;color:white">Workance</td><td align="right" style="font-size:12px;color:#bcd9d8">${template.security?'Seguridad':'Cuenta'}</td></tr></table>
</td></tr>
<tr><td style="padding:25px 24px 24px">
<h1 style="margin:0 0 12px;color:#183d49;font-size:25px;line-height:31px;letter-spacing:-0.5px">${template.title}</h1>
<p style="margin:0;color:#3c5461;font-size:15px;line-height:23px;word-break:break-word;overflow-wrap:anywhere">${template.message}</p>
${control}
</td></tr>
<tr><td bgcolor="#f7f9fa" style="padding:15px 24px;border-top:1px solid #dce5e8;color:#4d626e;font-size:13px;line-height:20px">${template.tip}</td></tr>
</table><!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  }

  function settings() {
    const result = {};
    for (const template of templates) {
      result['mailer_subjects_' + template.key] = template.subject;
      result['mailer_templates_' + template.key + '_content'] = html(template);
    }
    return result;
  }

  const api = {templates, html, settings};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WorkanceAuthMail = api;
})();
