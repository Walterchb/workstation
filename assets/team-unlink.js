/* Los vínculos se administran en el equipo; la actividad original pertenece a su autor. */
(() => {
  'use strict';
  const current = ctx => !ctx.isCurrentSpace || ctx.isCurrentSpace();
  const manageable = ctx => current(ctx) && (ctx.canEdit?.()!==false || typeof ctx.requestLinkEdit==='function');
  const canRecord = (ctx,teamId,row) => Boolean(manageable(ctx) && teamId && ctx.user?.id && row?.kind==='activity' &&
    row.authorId===ctx.user.id && (!ctx.space?.id || ctx.space.id===teamId));
  function canGoal(ctx,teamId,goalId,records=[]) {
    return Boolean(manageable(ctx) && ctx.user?.id && teamId && goalId && (!ctx.space?.id || ctx.space.id===teamId) &&
      (ctx.state?.goals?.some(g=>g.workspaceLinks?.[teamId]===goalId) ||
       ctx.state?.tasks?.some(t=>t.share?.teamId===teamId && t.share.goalId===goalId) ||
       records.some(row=>row.goalId===goalId && canRecord(ctx,teamId,row))));
  }

  function isAdmin(ctx,team) {
    return Boolean(manageable(ctx) && ctx.user?.id && team?.id && team.role==='admin' &&
      (!ctx.space?.id || ctx.space.id===team.id) && Array.isArray(team.members));
  }
  const departed = (team,row) => row.kind==='activity' && !team.members.some(member=>member.id===row.authorId);
  const canRetireRecord = (ctx,team,row) => isAdmin(ctx,team) && row && departed(team,row);
  function retireGoalLabel(ctx,team,goalId) {
    if (!isAdmin(ctx,team) || !team.goals?.some(goal=>goal.id===goalId)) return '';
    const records=(team.records || []).filter(r=>r.goalId===goalId);
    if (records.length && !records.some(row=>departed(team,row))) return '';
    return records.some(row=>!departed(team,row))?'Retirar aportes de exintegrantes':'Retirar objetivo del equipo';
  }
  function retirementDescription(preview,activity) {
    if (activity) return '«'+preview.title+'» dejará de figurar en este equipo. Su autor conserva la actividad en Personal.';
    const quantity=preview.records;
    const history=quantity ? ' Se retirará'+(quantity===1?' una actividad':'n '+quantity+' actividades')+' de exintegrantes.' : '';
    if (preview.goalRemoved) return 'Se retirará el objetivo «'+preview.title+'» del equipo.'+history+' Los originales personales se conservarán.';
    const retained=preview.remainingRecords ? ' Conserva '+preview.remainingRecords+(preview.remainingRecords===1?' registro compartido.':' registros compartidos.') :
      ' Un integrante activo sigue teniendo un vínculo con este objetivo.';
    return 'El objetivo «'+preview.title+'» seguirá en el equipo.'+retained+history+
      (preview.canRetire && !quantity?' Se retirarán los vínculos de exintegrantes.':'');
  }

  function open(ctx,args,onSuccess) {
    if (!current(ctx) || document.querySelector('dialog[data-team-unlink][open]')) return;
    if (ctx.canEdit?.()===false) {
      ctx.requestLinkEdit?.(()=>{ if (ctx.canEdit?.() && current(ctx)) open(ctx,args,onSuccess); });
      return;
    }
    const box=document.createElement('dialog');
    box.className='mobile-edit-dialog';
    box.dataset.teamUnlink='';
    box.dataset.editDialog='';
    box.setAttribute('aria-labelledby','team-unlink-title');
    box.setAttribute('aria-describedby','team-unlink-description');
    box.innerHTML='<h2 id="team-unlink-title"></h2><p id="team-unlink-description" role="status" aria-live="polite"></p>'+
      '<div><button type="button" class="btn ghost" data-unlink-cancel>Cancelar</button>'+
      '<button type="button" class="btn primary" data-unlink-confirm disabled>Desvincular</button></div>';
    const heading=box.querySelector('h2'), description=box.querySelector('p');
    const confirm=box.querySelector('[data-unlink-confirm]'), cancel=box.querySelector('[data-unlink-cancel]');
    const activity=args.kind==='activity', admin=args.scope==='departed';
    heading.textContent=admin?(activity?'¿Retirar la actividad del equipo?':'Revisar retiro del objetivo'):activity?'¿Desvincular esta actividad?':'¿Desvincular tus aportes al objetivo?';
    let preview=null,busy=false;
    const live=()=>box.open && current(ctx);
    async function load() {
      preview=null;
      confirm.disabled=true;
      description.textContent=admin?'Comprobando los aportes y vínculos del equipo…':'Consultando los registros que compartiste…';
      try {
        const result=await window.JStore.spaceRequest('unlinkPreview',args);
        if (!live()) return;
        if (!result?.snapshot || !Number.isSafeInteger(result.records)) throw new Error('No se pudo verificar el vínculo.');
        preview=result;
        description.textContent=admin?retirementDescription(result,activity):activity?'«'+result.title+'» dejará de verse en este equipo. Conservarás el registro completo en Personal.':
          'Se retirará tu vínculo con «'+result.title+'»'+(result.records?' y '+result.records+
          (result.records===1?' actividad que compartiste':' actividades que compartiste'):'')+
          '. Tus actividades seguirán en Personal y los aportes de otros integrantes seguirán en el equipo.';
        confirm.textContent=admin ? (activity?'Retirar actividad':result.goalRemoved?'Retirar objetivo':'Retirar aportes') : 'Desvincular';
        confirm.disabled=admin && !result.canRetire;
      } catch(error) {
        if (!live()) return;
        description.textContent=error.message || 'No se pudo consultar el vínculo.';
        confirm.textContent='Reintentar';
        confirm.disabled=error.code==='ACCESS';
      }
    }
    cancel.onclick=()=>{if(!busy)box.close();};
    box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    box.addEventListener('close',()=>box.remove(),{once:true});
    confirm.onclick=async()=>{
      if (!live() || busy || ctx.canEdit?.()===false) return;
      if (!preview) {void load();return;}
      busy=true;
      confirm.disabled=true;
      cancel.disabled=true;
      try {
        await window.JCollab.runSpace('unlink',{...args,snapshot:preview.snapshot});
      } catch(error) {
        busy=false;
        if (!live()) return;
        description.textContent=error.message || 'No se pudo confirmar la desvinculación.';
        if (error.code==='CONFLICT') {
          preview=null;
          confirm.textContent='Revisar cambios';
        }
        confirm.disabled=error.code==='ACCESS';
        cancel.disabled=false;
        return;
      }
      if (!live()) return;
      box.close();
      onSuccess?.();
      ctx.toast?.(admin?(activity?'Actividad retirada del equipo.':preview.goalRemoved?'Objetivo retirado del equipo.':'Aportes de exintegrantes retirados.'):activity?'Actividad desvinculada del equipo.':'Desvinculaste tus aportes al objetivo.');
      void ctx.refreshPersonal?.();
    };
    document.body.append(box);
    box.showModal();
    cancel.focus();
    void load();
  }

  window.addEventListener('workance:teams-changed',event=>{
    if (event.detail?.action==='unlink') window.dispatchEvent(new CustomEvent('workance:space-data-changed',{detail:event.detail}));
  });
  window.JTeamUnlink=Object.freeze({
    canRecord,canGoal,canRetireRecord,retireGoalLabel,
    retireRecord:(ctx,team,row,onSuccess)=>{
      if (canRetireRecord(ctx,team,row)) open(ctx,{teamId:team.id,scope:'departed',kind:'activity',recordId:row.id},onSuccess);
    },
    retireGoal:(ctx,team,goalId,onSuccess)=>{
      if (retireGoalLabel(ctx,team,goalId)) open(ctx,{teamId:team.id,scope:'departed',kind:'goal',goalId},onSuccess);
    },
    record:(ctx,teamId,row,onSuccess)=>{
      if (canRecord(ctx,teamId,row)) open(ctx,{teamId,kind:'activity',recordId:row.id},onSuccess);
    },
    goal:(ctx,teamId,goalId,onSuccess,records=[])=>{
      if (canGoal(ctx,teamId,goalId,records)) open(ctx,{teamId,kind:'goal',goalId},onSuccess);
    }
  });
})();
