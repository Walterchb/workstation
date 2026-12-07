/* El vínculo se guarda en el objetivo personal. Sólo el registro de una jornada suma trabajo. */
(() => {
  'use strict';

  async function readThread(teamId, goalId, threadId) {
    const result = await window.JStore.teamPeopleRequest('thread',{teamId,goalId,threadId});
    const row = result?.record;
    if (result?.teamId !== teamId || result.goal?.id !== goalId || row?.goalId !== goalId ||
        (row.threadId || row.id) !== threadId || row.linked === false ||
        row.kind !== 'activity' || row.data?.kind === 'space' || !row.data?.title?.trim()) {
      throw new Error('Esta actividad ya no está disponible en el objetivo del equipo.');
    }
    return result;
  }

  const active = ctx => ctx.isCurrentPage?.() !== false && ctx.isCurrentSpace?.() !== false;

  function withEdit(ctx, action) {
    if (!active(ctx)) return false;
    if (ctx.canEdit?.() !== false) return action();
    ctx.requestLinkEdit?.(() => { if (active(ctx) && ctx.canEdit?.()) void action(); });
    return false;
  }

  function actions(ctx, teamId) {
    return {
      useTeamGoal:goalId => window.JSpaceActivities.useGoalInPersonal(ctx,teamId,goalId),
      useTeamActivity:(goalId,threadId) => withEdit(ctx, async () => {
        try {
          const previous = ctx.state.goals.flatMap(item=>item.activityLinks || [])
            .find(link=>link.teamId===teamId && link.goalId===goalId && link.threadId===threadId);
          const {goal,record,teamName,linkedToMe} = await readThread(teamId,goalId,threadId);
          if (!active(ctx) || ctx.canEdit?.() === false) return false;
          const renewal = previous && linkedToMe === false ? {previous:previous.linkId} : null;
          const saved = await ctx.mutate(state => window.JModel.linkTeamActivity(state,teamId,teamName,goal,record,renewal));
          if (saved && active(ctx)) ctx.toast('Actividad vinculada a tu objetivo en Personal.');
          return saved;
        } catch (error) {
          if (active(ctx)) ctx.toast(error.message || 'No se pudo vincular la actividad.');
          return false;
        }
      })
    };
  }

  async function continuation(ctx, link) {
    const result = await readThread(link.teamId,link.goalId,link.threadId);
    if (!active(ctx) || ctx.space?.id || ctx.canEdit?.() === false) return null;
    const goal = ctx.state.goals.find(item => window.JModel.linkedActivities(item).some(ref =>
      ref.teamId === link.teamId && ref.goalId === link.goalId && ref.threadId === link.threadId));
    if (!goal || result.linkedToMe === false) {
      throw new Error('Vuelve a vincular esta actividad desde los objetivos del equipo.');
    }
    const row = window.JSheetModel.continueTeamRecord(ctx.state,ctx.date,link.teamId,result.record);
    row.goalId = goal.id;
    return row;
  }

  function listHTML(goal,ctx) {
    if (ctx.space?.id) return '';
    const esc = window.JUI.esc;
    const links = goal.activityLinks || [];
    if (!links.length) return '';
    return '<section class="wpa-bookmarks" aria-label="Actividades vinculadas"><h4>Actividades vinculadas</h4>' +
      links.map((link,index) => '<div><span><strong>' + esc(link.title) + '</strong>' +
        (link.teamName ? '<small>' + esc(link.teamName) + '</small>' : '') + '</span>' +
        '<span class="wpa-bookmark-actions">'+
        (goal.workspaceLinks?.[link.teamId] === link.goalId ? '<button type="button" class="ji-goal-sheet-link" data-personal-thread="'+index+'">'+
          ctx.icon('plus',14)+' Registrar avance</button>' : '')+
        '<button type="button" class="ji-goal-sheet-link wpa-remove" data-forget-thread="'+index+'">Quitar vínculo</button></span></div>').join('')+'</section>';
  }

  function bindList(browser,goal,ctx) {
    if (ctx.space?.id) return;
    for (const button of browser.querySelectorAll('[data-forget-thread]')) {
      const link = goal.activityLinks[Number(button.dataset.forgetThread)];
      button.onclick = () => withEdit(ctx, async () => {
        button.disabled = true;
        const saved = await ctx.mutate(state => window.JModel.removeTeamActivityLink(state,goal.id,link));
        if (saved && active(ctx)) ctx.toast('Vínculo quitado de tu lista personal.');
        button.disabled = false;
      });
    }
    for (const button of browser.querySelectorAll('[data-personal-thread]')) {
      const link = goal.activityLinks[Number(button.dataset.personalThread)];
      if (!link) continue;
      button.onclick = () => withEdit(ctx, async () => {
        if (!active(ctx)) return;
        button.disabled = true;
        try {
          const row = await continuation(ctx,link);
          if (!row || !active(ctx)) return;
          const existing = ctx.state.tasks.find(task => task.date === ctx.date && task.share?.teamId === link.teamId &&
            task.share.goalId === link.goalId && task.share.threadId === link.threadId);
          window.JSheet.open(ctx,existing ? {taskId:existing.id,mode:'full'} : {continuation:row,mode:'full'});
        } catch (error) {
          if (active(ctx)) ctx.toast(error.message || 'No se pudo abrir la actividad vinculada.');
        } finally { button.disabled = false; }
      });
    }
  }

  window.JPersonalTeamLinks = Object.freeze({actions,continuation,listHTML,bindList});
})();
