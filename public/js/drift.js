'use strict';

const { request, setToken } = DriftBackend;
const resource = (name, id) => '/' + name + (id === undefined ? '' : '/' + encodeURIComponent(id));
const dashboardSettings = {
  calendar: 'showCalendar', tasks: 'showTodos', timers: 'showTimers', pc: 'showPC',
  privacy: 'privacy', quiet: 'quietEnabled', from: 'quietStart', until: 'quietEnd',
  mode: 'mode', size: 'textSize', empty: 'emptyMsg'
};
const apiState = {};
let account = null;
let accountRequest;
let connected = false;
let busy = false;
let dirtyForm = null;
let paintQueued = false;
let needsPaint = false;
let focusDuration = 1500;
let previousTimerStatuses = '';
const focusId = 'studio-focus';

function receive(data) {
  const modelUpdates = Object.entries(data).filter(([key,value]) =>
    ['todos','timers','calendar','display','note','routines','time'].includes(key) &&
    JSON.stringify(value) !== JSON.stringify(apiState[key])
  );
  const zoneChanged = !!data.timeZone && data.timeZone !== DashboardTime.zone;
  const previousDay=today();
  DashboardTime.setZone(data.timeZone);
  DashboardTime.sync(data.now);
  if (selectedDay===previousDay && previousDay!==today()) selectedDay=today();
  if (data.pc && data.pc.updatedAt !== state.pc.updatedAt) {
    state.pc = data.pc;
    for (const [key,value] of Object.entries({ CPU:data.pc.cpu, GPU:data.pc.gpu, RAM:data.pc.ram, Disk:data.pc.disks?.[0]?.pct })) {
      if (Number.isFinite(value)) {
        pcHistory[key].push(value);
        if (pcHistory[key].length > 19) pcHistory[key].shift();
      } else pcHistory[key].length = 0;
    }
    updateTelemetry();
  }
  if (zoneChanged || modelUpdates.length) {
    Object.assign(apiState, Object.fromEntries(modelUpdates));
    updateModel();
    repaint();
  }
}

function updateModel() {
  state.tasks = (apiState.todos || []).map(t => {
    const repeat = t.repeat === 'none' || !t.repeat ? 'once' : t.repeat;
    const due = Number.isFinite(t.dueAt) ? wallDate(t.dueAt) : null;
    const time = repeat === 'once' ? due ? clock(due) : '' : t.dueTime || '';
    const priority = t.priority || 'normal';
    return {
      id:t.id, title:t.text, dueAt:t.dueAt, done:t.done, repeat,
      completed:t.doneOn, weekday:t.dueWeekday, priority:priority[0].toUpperCase()+priority.slice(1),
      day:due ? dayKey(due) : repeat === 'weekly' && time ? dayKey(addDay(dateAt(today()), t.dueWeekday-weekday(today()))) : '',
      time
    };
  });
  const timers = apiState.timers || [];
  const focus = timers.find(t => t.type === 'short' && t.name === 'Studio focus');
  state.timers = timers.map(t => {
    const seconds = t.durationSec || (t.targetAt && Math.round((t.targetAt-t.createdAt)/1000)) || t.pausedLeftSec || 1500;
    const ready = !t.done && !t.targetAt && t.pausedLeftSec == null;
    return {
      id:t.id, name:t.name, done:t.done, end:t.targetAt || 0,
      color:/^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#4c489f',
      seconds:Math.max(1,seconds), left:ready ? Math.max(1,seconds) : t.pausedLeftSec || 0,
      ready, focus:t === focus
    };
  });
  if (focus) state.timers.unshift(...state.timers.splice(timers.indexOf(focus),1));
  else state.timers.unshift({
    id:focusId, name:'Studio focus', seconds:focusDuration, left:focusDuration,
    end:0, ready:true, focus:true, placeholder:true, color:'#4c489f'
  });
  state.routines = apiState.routines || [];
  state.note = apiState.note?.text || '';
  state.offset = (apiState.time?.offsetSec || 0)*1000;
  state.calendar = apiState.calendar || {};
  if (apiState.display) {
    for (const [key,field] of Object.entries(dashboardSettings)) state.settings[key] = apiState.display[field];
  }
}

function closeMenu() {
  document.body.classList.remove('menu-open');
  $('.mobile-menu').setAttribute('aria-expanded','false');
}
function updateDim() {
  const s = state.settings,now = clock(wallDate(DashboardTime.now()));
  const quiet = s.from<s.until ? now>=s.from&&now<s.until : s.from!==s.until&&(now>=s.from||now<s.until);
  document.body.classList.toggle('dimmed',['tablet','chatgpt'].includes(route())&&s.quiet&&quiet);
}
function updateWorkspaceStatus() {
  const status=$('#workspace-status'),text=!connected?'Reconnecting…':account?.loggedIn?'Admin signed in':'Live workspace';
  if (status.textContent!==text) status.textContent=text;
}
function updateTelemetry() {
  const current = $('#work-view .pc');
  if (current) current.outerHTML = telemetry();
}
function render() {
  needsPaint=false;
  const id = route(),chat = id==='chatgpt',admin = !chat&&id!=='tablet';
  if (admin) lastAdmin = workspaceSection() || id;
  document.body.classList.toggle('tablet-view',!admin);
  $('#crumb').textContent = pages[id][0];
  const mode = admin?'admin':chat?'chatgpt':'dashboard';
  $('[data-mode="admin"]').href = '#'+lastAdmin;
  for (const a of $$('#mode-nav a')) {
    if (a.dataset.mode===mode) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  $('#navigation').innerHTML = nav();
  $$('#navigation a').forEach(a => {
    const label=pages[a.hash.slice(1)][0];
    a.setAttribute('aria-label',label);
    a.title=label;
  });
  const view=$('#work-view');
  const voiceHelpOpen=$('#voice-help')?.open;
  const noteDraft=id==='workspace' && dirtyForm?.isConnected && dirtyForm.dataset.form==='note' ? dirtyForm : null;
  view.hidden=chat;
  // Child panels are rebuilt on a model update. Only enter on navigation.
  const populated=Object.keys(apiState).length>0;
  view.classList.toggle('view-arrival',populated && view.dataset.route!==id);
  if (populated) view.dataset.route=id;
  view.innerHTML=chat?'':content(id);
  if (noteDraft) view.querySelector('form[data-form="note"]').replaceWith(noteDraft);
  if (voiceHelpOpen && id==='connections') $('#voice-help').open=true;
  previousTimerStatuses=timerStatuses();
  $('#chatgpt-panel').hidden=!chat;
  $$('[data-glyph]').forEach(el => { el.innerHTML=ic(el.dataset.glyph); });
  document.title='Drift · '+pages[id][0];
  updateDim();
  drawHorizon();
}
function repaint() {
  needsPaint=true;
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    if (!needsPaint || busy || $('#modal').open || (dirtyForm?.isConnected && dirtyForm.dataset.form!=='note')) return;
    const active = document.activeElement;
    if (active?.closest('#work-view,#navigation') && active.matches('input,textarea,select,button,a,summary,[data-workspace-heading]')) {
      const find = Array.from(active.attributes).filter(a => a.name.startsWith('data-') || ['id','href','name'].includes(a.name));
      const bounds = active.matches('[data-workspace-heading]') && active.getBoundingClientRect();
      render();
      const replacement = active.isConnected ? active : find.length && $$('#work-view *,#navigation a').find(el =>
        el.tagName===active.tagName && find.every(a => el.getAttribute(a.name)===a.value)
      );
      if (replacement) {
        replacement.focus({preventScroll:true});
        if (bounds && bounds.top>=0 && bounds.bottom<=innerHeight) replacement.scrollIntoView?.({block:'nearest'});
      }
    } else render();
  });
}

function modal(title,body,submitLabel,onSubmit,deleteAction) {
  const dialog = $('#modal');
  if (!dialog.open) modalReturn = document.activeElement;
  $('#modal-heading').textContent = title;
  $('#modal-body').innerHTML = body;
  $('#modal-footer').innerHTML = (deleteAction?act('delete-current','Delete','','btn danger'):'')+
    act('close','Cancel','','btn')+'<button class="btn primary" type="submit">'+esc(submitLabel)+'</button>';
  submitModal = onSubmit;
  dialog._remove = deleteAction;
  if (!dialog.open) dialog.showModal();
  ($('#modal-body input:not([type=hidden]),#modal-body textarea,#modal-body select')||$('#modal-footer button[type=submit]')).focus();
}
function confirmRemove(label,path) {
  modal('Delete '+label+'?','<p class="body-copy">This removes it from the dashboard and tablet.</p>','Delete',
    () => write(path,'DELETE',undefined,'Deleted.',true));
}

function getAccount() {
  if (!accountRequest) {
    accountRequest = request('/me').then(data => {
      account = data;
      if (!account.loggedIn) setToken(null);
      updateWorkspaceStatus();
      return account;
    }).finally(() => { accountRequest=undefined; });
  }
  return accountRequest;
}
function accountDialog() {
  if (account?.loggedIn) {
    modal('Admin account','<p class="body-copy">You are signed in to this dashboard.</p>','Sign out',
      () => run(async () => {
        await request('/logout','POST');
        setToken(null);
        await getAccount();
      },'Signed out.',true));
    return;
  }
  const setup = account?.needsSetup;
  modal(setup?'Set up admin access':'Admin sign in',
    field('Username','user',input('user','text','','required maxlength="32" autocomplete="username"'))+
    field('Password','pass',input('pass','password','','required autocomplete="'+(setup?'new-password':'current-password')+'"'+(setup?' minlength="6"':''))),
    setup?'Create account':'Sign in',f => run(async () => {
      const result = await request(setup?'/setup':'/login','POST',{user:f.user.value.trim(),pass:f.pass.value});
      setToken(result.token);
      account={loggedIn:true,needsSetup:false};
      updateWorkspaceStatus();
    },'Signed in.',true));
}
async function authorize() {
  try {
    if (!account) await getAccount();
    if (account.loggedIn) return true;
    if (!$('#modal').open) accountDialog();
  } catch {
    notice('Could not reach the dashboard server.');
  }
  return false;
}
async function run(operation,message,close=false,refresh=false) {
  if (busy) return;
  busy=true;
  const dialog=$('#modal');
  const buttons=$$('#modal button').filter(button => !button.disabled);
  buttons.forEach(button => { button.disabled=true; });
  try {
    await operation();
    if (refresh) await sync.refreshAfterWrite();
    if (close && dialog.open) dialog.close();
    if (message) notice(message);
    return true;
  } catch (error) {
    notice(error.message || 'Dashboard request failed.');
    if (refresh) await sync.refreshAfterWrite();
    if (error.status===401 && account?.loggedIn) {
      setToken(null);
      account=null;
      updateWorkspaceStatus();
      if (dialog.open) dialog.close();
    }
  } finally {
    buttons.forEach(button => { button.disabled=false; });
    busy=false;
    if (refresh || needsPaint) repaint();
  }
}
async function write(path,method,data,message,close=false) {
  if (!await authorize()) {
    repaint();
    return false;
  }
  return run(() => request(path,method,data),message,close,true);
}

const input=(name,type,value,attrs='')=>'<input type="'+type+'" name="'+name+'" value="'+esc(value)+'" '+attrs+'>';
function taskDialog(t) {
  const repeats=t?.repeat||'once';
  modal(t?'Edit task':'New task',field('Task name','title',input('title','text',t?.title||'','maxlength="200" required'))+
    '<div class="field-pair">'+field('Priority','priority','<select name="priority">'+['Normal','High','Low'].map(v=>option(v,v,t?.priority||'Normal')).join('')+'</select>')+
    field('Repeat','repeat','<select name="repeat">'+['once','daily','weekly'].map(v=>option(v,v[0].toUpperCase()+v.slice(1),repeats)).join('')+'</select>')+'</div>'+
    '<div class="field-pair">'+field('Due date','day',input('day','date',t?.day||''))+field('Due time','time',input('time','time',t?.time||''))+'</div>',
    t?'Save task':'Add task',async f=>{
      const text=f.title.value.trim(),day=f.day.value,time=f.time.value,repeat=f.repeat.value;
      if (!text) { f.title.setCustomValidity('Enter a task name.'); f.title.reportValidity(); return; }
      if (!day&&(repeat==='weekly'||(repeat==='once'&&time))) {
        f.day.setCustomValidity('Choose a due date.'); f.day.reportValidity(); return;
      }
      const data={
        text, repeat:repeat==='once'?'none':repeat, priority:f.priority.value.toLowerCase(),
        dueAt:repeat==='once'&&day?(time?day+'T'+time:day):null,
        dueTime:repeat!=='once'?time:null, dueWeekday:day?weekday(day):0
      };
      if (await write(resource('todos',t?.id),t?'PATCH':'POST',data,t?'Task updated.':'Task added.',true)) filter='all';
    },t?()=>confirmRemove('task',resource('todos',t.id)):null);
}

function timerFields(method) {
  const holder=$('#timer-fields');
  if (method==='keep') holder.innerHTML='';
  if (method==='duration') holder.innerHTML=field('Duration in minutes','minutes',input('minutes','number','25','min="1" max="525600" required'));
  if (method==='target') holder.innerHTML=field('Target date and time','target',input('target','datetime-local',dayKey(addDay(dateAt(today()),1))+'T09:00','min="'+today()+'T'+clock(wallDate(DashboardTime.now()))+'" required'));
  if (method==='clock') holder.innerHTML=field('Next occurrence of','at',input('at','time','09:00','required'));
}
function timerDialog(t) {
  modal(t?'Edit timer':'New timer',field('Timer name','name',input('name','text',t?.name||'','maxlength="60" required'))+
    '<div class="field-pair">'+field('Set by','method','<select name="method" id="timer-method">'+(t?option('keep','Keep countdown','keep'):'')+option('duration','Duration',t?'keep':'duration')+option('target','Target date','')+option('clock','Clock time','')+'</select>')+
    field('Timer color','color',input('color','color',t?.color||'#4c489f'))+'</div><div id="timer-fields"></div>',t?'Save timer':'Start timer',f=>{
      const nameField=f.namedItem('name'),name=nameField.value.trim();
      if (!name) { nameField.setCustomValidity('Enter a timer name.'); nameField.reportValidity(); return; }
      const data={name,color:f.color.value};
      switch (f.method.value) {
        case 'duration':Object.assign(data,t?{targetAt:DashboardTime.now()+Number(f.minutes.value)*60000}:{type:'short',mins:Number(f.minutes.value)});break;
        case 'target':Object.assign(data,t?{targetAt:f.target.value}:{type:'long',date:f.target.value});break;
        case 'clock':Object.assign(data,t?{atTime:f.at.value}:{type:'short',atTime:f.at.value});break;
      }
      return write(resource('timers',t?.id),t?'PATCH':'POST',data,t?'Timer updated.':'Timer started.',true);
    },t?()=>confirmRemove('timer',resource('timers',t.id)):null);
  timerFields(t?'keep':'duration');
  if (t&&remaining(t)>0) {
    $('#timer-fields').insertAdjacentHTML('afterend','<div class="form-foot">'+act('finish-timer','Mark timer done','check','btn sm','data-id="'+esc(t.id)+'"')+'</div>');
  }
}
function stepInput(i) {
  return '<div class="step-edit"><input type="text" data-item="'+esc(i.id)+'" value="'+esc(i.text)+'" aria-label="Checklist step" required maxlength="120">'+smallBtn('remove-step','Remove step','x')+'</div>';
}
function routineDialog(r) {
  const items=r?.items||[{text:''}];
  modal(r?'Edit routine':'New routine',field('Routine name','name',input('name','text',r?.name||'','maxlength="80" required'))+
    field('Reset','repeat','<select name="repeat">'+option('daily','Daily',r?.repeat||'daily')+option('weekly','Weekly',r?.repeat||'daily')+'</select>')+
    '<div class="step-editor"><div class="small">Checklist steps</div><div id="step-inputs">'+items.map(stepInput).join('')+'</div>'+act('add-step','Add step','plus','btn sm')+'</div>',r?'Save routine':'Create routine',f=>{
      const nameField=f.namedItem('name'),textFields=$$('#step-inputs input');
      const blank=[nameField,...textFields].find(el=>!el.value.trim());
      if (blank) { blank.setCustomValidity('Enter a name or step.'); blank.reportValidity(); return; }
      const data={name:nameField.value.trim(),repeat:f.repeat.value,items:textFields.map(el=>({id:el.dataset.item||undefined,text:el.value.trim()}))};
      return write(resource('routines',r?.id),r?'PATCH':'POST',data,r?'Routine updated.':'Routine created.',true);
    },r?()=>confirmRemove('routine',resource('routines',r.id)):null);
}
function editNote() {
  modal('Edit pinned note',field('Note on the tablet','note','<textarea name="note" maxlength="1000" rows="5">'+esc(state.note)+'</textarea>'),'Save note',
    f=>write('/note','POST',{text:f.note.value.trim()},'Pinned note saved.',true));
}
async function calendarDialog() {
  if (!await authorize()) return;
  await run(async () => {
    const {icsUrl}=await request('/settings');
    modal('Calendar feed',field('Private ICS URL','icsUrl',input('icsUrl','url',icsUrl,'maxlength="2000" autocomplete="off"'))+
      '<p class="small">Clear the URL to disconnect the feed.</p>','Save calendar',
      f=>write('/settings','POST',{icsUrl:f.icsUrl.value.trim()},'Calendar settings saved.',true));
  });
}

async function testSound() {
  let ctx;
  try {
    ctx=new (window.AudioContext||window.webkitAudioContext)();
    await ctx.resume();
    [660,880].forEach((hz,i)=>{
      const osc=ctx.createOscillator(),gain=ctx.createGain(),start=ctx.currentTime+i*.17;
      osc.frequency.value=hz;gain.gain.setValueAtTime(.001,start);gain.gain.exponentialRampToValueAtTime(.08,start+.015);
      gain.gain.exponentialRampToValueAtTime(.001,start+.4);osc.connect(gain).connect(ctx.destination);osc.start(start);osc.stop(start+.42);
      if (i===1) osc.onended=()=>ctx.close();
    });
    notice('Playing the alarm chime.');
  } catch {
    ctx?.close().catch(()=>{});
    notice('Sound is unavailable on this device.');
  }
}
async function exportFile() {
  if (!await authorize()) return;
  await run(async () => {
    const backup=await request('/export');
    const href=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
    const a=document.createElement('a');
    a.href=href;
    a.download='tablet-dashboard-export.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  },'Dashboard backup exported.');
}
async function readBackup(input) {
  try {
    const file=input.files[0];
    if (!file) return;
    if (file.size>256*1024) throw new Error();
    const data=JSON.parse(await file.text());
    if (!['tablet-dashboard-v1','tablet-dashboard-v2'].includes(data?.format) || !Array.isArray(data.todos) || !Array.isArray(data.timers)) throw new Error();
    modal('Restore this workspace?','<p class="body-copy">Replace saved dashboard data with '+data.todos.length+' tasks and '+data.timers.length+' timers from this backup?</p>','Restore backup',
      ()=>write('/import','POST',data,'Dashboard backup restored.',true));
  } catch {
    notice('Choose a valid Tablet Dashboard backup up to 256 KB.');
  } finally {
    input.value='';
  }
}
function setTaskDone(task,done,close=false) {
  return write(resource('todos',task.id),'PATCH',{done},done?'Task completed.':'Task reopened.',close);
}
async function submitCheck(element,previous,save) {
  element.disabled=true;
  try {
    if (!await save()) element.checked=previous;
  } finally {
    element.disabled=false;
  }
}
function openEntry(record,day) {
  if (!record) return;
  const task=record.task;
  const editable=task&&(task.repeat==='once'||period(day,task.repeat)===period(today(),task.repeat));
  const detail='<p class="detail-kind">'+esc(record.kind)+'</p><p class="detail-date">'+esc(fmt(dateAt(day),{weekday:'long',month:'long',day:'numeric'}))+' · '+esc(displayTime(record.time)||'All day')+'</p><p class="body-copy">'+esc(record.detail)+'</p>';
  if (editable) {
    modal(record.name,detail,isDone(task,day)?'Mark open':'Mark complete',
      async ()=>{ if (await authorize()) setTaskDone(task,!isDone(task,day),true); });
  } else {
    modal(record.name,detail,'Close',()=>$('#modal').close());
    $('#modal-footer [data-action="close"]').remove();
  }
}
function toggleTimer(timer) {
  const status=timerState(timer);
  const message={Ready:'Timer started.',Finished:'Timer restarted.',Paused:'Timer resumed.',Running:'Timer paused.'}[status];
  if (timer.placeholder) {
    return write('/timers','POST',{type:'short',name:timer.name,color:timer.color,mins:timer.seconds/60},message);
  }
  const data=status==='Paused'?{action:'resume'}:status==='Running'?{action:'pause'}:
    {targetAt:DashboardTime.now()+timer.seconds*1000,done:false};
  return write(resource('timers',timer.id),'PATCH',data,message);
}
function changeSelectedDay(day,selector) {
  selectedDay=day;
  render();
  $(selector)?.focus();
}
const getTimer=id=>state.timers.find(t=>t.id===id);
const getTask=id=>state.tasks.find(t=>t.id===id);
const getRoutine=id=>state.routines.find(r=>r.id===id);
const adminAction=async action=>{
  if (await authorize()) action();
};
document.addEventListener('click',async e=>{
  const entry=e.target.closest('[data-entry]');
  if (entry) {
    const day=selectedDay,record=eventsForDay(day)[Number(entry.dataset.entry)];
    if (record?.task&&!await authorize()) return;
    openEntry(record,day);
    return;
  }
  const day=e.target.closest('[data-day]');
  if (day) {
    changeSelectedDay(day.dataset.day,'[data-day="'+day.dataset.day+'"]');
    return;
  }
  const b=e.target.closest('[data-action]');
  if (!b || busy) return;
  const id=b.dataset.id;
  switch (b.dataset.action) {
    case 'menu':
      if (document.body.classList.contains('menu-open')) {
        closeMenu();
        $('.mobile-menu').focus();
      } else {
        document.body.classList.add('menu-open');
        $('.mobile-menu').setAttribute('aria-expanded','true');
        $('#navigation a[aria-current]')?.focus();
      }
      break;
    case 'account':
      try { await getAccount(); accountDialog(); }
      catch { notice('Could not reach the dashboard server.'); }
      break;
    case 'filter':
      filter=b.dataset.value;
      render();
      $('[data-value="'+filter+'"]').focus();
      break;
    case 'new-task':adminAction(()=>taskDialog());break;
    case 'edit-task':adminAction(()=>{ const task=getTask(id); if (task) taskDialog(task); });break;
    case 'new-timer':adminAction(()=>timerDialog());break;
    case 'edit-timer':adminAction(()=>{ const timer=getTimer(id); if (timer) timerDialog(timer); });break;
    case 'finish-timer':write(resource('timers',id),'PATCH',{done:true},'Timer marked done.',true);break;
    case 'toggle-timer': {
      const timer=getTimer(id);
      if (timer) toggleTimer(timer);
      break;
    }
    case 'reset-timer':
      if (!getTimer(id)?.placeholder) write(resource('timers',id),'PATCH',{action:'reset'},'Timer reset.');
      break;
    case 'today':changeSelectedDay(today(),'[data-action="today"]');break;
    case 'day-prev':
    case 'day-next':
      changeSelectedDay(dayKey(addDay(dateAt(selectedDay),b.dataset.action==='day-prev'?-7:7)),'[data-action="'+b.dataset.action+'"]');
      break;
    case 'edit-note':adminAction(editNote);break;
    case 'new-routine':adminAction(()=>routineDialog());break;
    case 'edit-routine':adminAction(()=>{ const routine=getRoutine(id); if (routine) routineDialog(routine); });break;
    case 'add-step':
      if ($$('#step-inputs .step-edit').length>=20) { notice('Use up to 20 checklist steps.'); break; }
      $('#step-inputs').insertAdjacentHTML('beforeend',stepInput({text:''}));
      $('#step-inputs .step-edit:last-child input').focus();
      break;
    case 'remove-step':b.closest('.step-edit').remove();break;
    case 'close':$('#modal').close();break;
    case 'delete-current':$('#modal')._remove?.();break;
    case 'calendar-settings':calendarDialog();break;
    case 'clock-reset':
      if (await write('/time','POST',{action:'reset'},'Display clock set to real time.')) { dirtyForm=null; repaint(); }
      break;
    case 'sound':testSound();break;
    case 'export':exportFile();break;
    case 'import':if (await authorize()) $('#import-file').click();break;
  }
});
document.addEventListener('change',e=>{
  const el=e.target;
  if (el.id==='clock-format') {
    if (el.value!=='12' && el.value!=='24') return;
    clockFormat=el.value;
    try { localStorage.setItem(clockFormatKey, clockFormat); } catch {}
    updateClockText();
    return;
  }
  if (el.dataset.preset) {
    const timer=getTimer(el.dataset.preset),seconds=Number(el.value);
    if (timer?.ready && Number.isFinite(seconds)) {
      if (timer.placeholder) { focusDuration=seconds; updateModel(); repaint(); }
      else write(resource('timers',timer.id),'PATCH',{action:'reset',mins:seconds/60},'Focus duration updated.');
    }
    return;
  }
  if (el.id==='timer-method') { timerFields(el.value); return; }
  if (el.id==='import-file') { readBackup(el); return; }
  if (el.dataset.checkTask) {
    const task=getTask(el.dataset.checkTask),done=el.checked;
    if (task) submitCheck(el,task.done,()=>setTaskDone(task,done));
  }
  if (el.dataset.step) {
    const routine=getRoutine(el.dataset.parent),item=routine?.items.find(i=>i.id===el.dataset.step),done=el.checked;
    if (item) {
      submitCheck(el,item.done,()=>write(resource('routines',routine.id)+resource('items',item.id),'PATCH',{done},'Checklist updated.'));
    }
  }
});
document.addEventListener('input',e=>{
  e.target.setCustomValidity?.('');
  if (e.target.closest('#dialog-form')) $('#dialog-form [name=day]')?.setCustomValidity('');
  const form=e.target.closest('#work-view form[data-form]');
  if (form) dirtyForm=form;
});
document.addEventListener('submit',async e=>{
  if (!e.target.matches('#dialog-form,#work-view form[data-form]')) return;
  e.preventDefault();
  if (busy) return;
  const f=e.target.elements;
  if (e.target.id==='dialog-form') { submitModal?.(f); return; }
  let result;
  switch (e.target.dataset.form) {
    case 'appearance': {
      const values=Object.fromEntries(Object.entries(dashboardSettings).map(([key,field])=>[field,f[key].type==='checkbox'?f[key].checked:f[key].value]));
      result=await write('/display','POST',values,'Display settings saved.');
      break;
    }
    case 'note':result=await write('/note','POST',{text:f.note.value.trim()},'Pinned note saved.');break;
    case 'clock':result=await write('/time','POST',{datetime:f.datetime.value},'Display clock updated.');break;
  }
  if (result) {
    if (dirtyForm===e.target) dirtyForm=null;
    repaint();
  }
});
$('#modal').addEventListener('close',()=>{
  submitModal=null;
  if (modalReturn?.isConnected) modalReturn.focus();
  if (needsPaint) repaint();
});
$('#modal').addEventListener('cancel',e=>{ if (busy) e.preventDefault(); });
function openChatPanel() {
  if (route()==='chatgpt'&&!$('#chatgpt-panel').hidden) return Promise.resolve(true);
  return new Promise(resolve=>{
    window.addEventListener('hashchange',async ()=>{
      await viewMotion?.finished.catch(()=>{});
      resolve(route()==='chatgpt'&&!$('#chatgpt-panel').hidden);
    },{once:true});
    location.hash='chatgpt';
  });
}
let swipe;
$('#content').addEventListener('touchstart',e=>{
  swipe=null;
  if (e.touches.length!==1 || e.target.closest('button,a,input,textarea,select,pre,.chat-reader')) return;
  const touch=e.touches[0];
  swipe={id:touch.identifier,x:touch.clientX,y:touch.clientY};
},{passive:true});
$('#content').addEventListener('touchcancel',()=>{ swipe=null; },{passive:true});
$('#content').addEventListener('touchend',e=>{
  if (!swipe) return;
  const touch=Array.from(e.changedTouches).find(t=>t.identifier===swipe.id);
  if (!touch) return;
  const dx=touch.clientX-swipe.x,dy=touch.clientY-swipe.y;
  swipe=null;
  if (Math.abs(dx)<60 || Math.abs(dx)<Math.abs(dy)*1.5) return;
  if (dx<0&&route()==='tablet') openChatPanel();
  if (dx>0&&route()==='chatgpt') location.hash='tablet';
},{passive:true});
$('.skip').addEventListener('click',e=>{e.preventDefault();$('#content').focus();});
$('#navigation').addEventListener('click',e=>{if(e.target.closest('a'))closeMenu();});
$('#content').addEventListener('click',focusCurrentWorkspaceLink);
$('#navigation').addEventListener('click',focusCurrentWorkspaceLink);
function focusCurrentWorkspaceLink(event) {
  const link=event.target.closest('.workspace-links a,#navigation a[href="#workspace"]');
  if (link && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
      link.hash===location.hash && route()==='workspace') {
    event.preventDefault();
    focusWorkspaceSection();
  }
}
function focusWorkspaceSection() {
  const section=workspaceSection();
  lastAdmin=section||'workspace';
  $('[data-mode="admin"]').href='#'+lastAdmin;
  for (const link of $$('.workspace-links a')) {
    if (link.hash==='#'+section) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
  const heading=section && document.getElementById(section+'-heading');
  if (heading) {
    heading.focus({preventScroll:true});
    heading.scrollIntoView?.({block:'start'});
  } else {
    window.scrollTo(0,0);
    $('#content').focus({preventScroll:true});
  }
}
document.addEventListener('keydown',e=>{
  if (e.target.matches('.day')&&['ArrowLeft','ArrowRight','Home'].includes(e.key)) {
    e.preventDefault();
    const day=e.key==='Home'?today():dayKey(addDay(dateAt(e.target.dataset.day),e.key==='ArrowLeft'?-1:1));
    changeSelectedDay(day,'[data-day="'+day+'"]');
  }
  if (e.key==='Escape'&&document.body.classList.contains('menu-open')) {
    closeMenu();
    $('.mobile-menu').focus();
  }
});
async function checkAdminRoute() {
  if (!['tablet','chatgpt'].includes(route())) await authorize();
}
let viewMotion;
window.addEventListener('hashchange',()=>{
  const wasChat=!$('#chatgpt-panel').hidden;
  const willChat=route()==='chatgpt';
  const content=$('#content');
  if ($('#modal').open) $('#modal').close();
  closeMenu();
  if (route()==='workspace' && $('.workspace-links')) {
    focusWorkspaceSection();
    checkAdminRoute();
    return;
  }
  dirtyForm=null;
  render();
  viewMotion?.cancel();
  viewMotion=null;
  content.style.removeProperty('overflow-x');
  if (wasChat!==willChat&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const panel=$(willChat?'#chatgpt-panel':'#work-view');
    viewMotion=panel.animate?.([{transform:'translateX('+(willChat?'16%':'-16%')+')',opacity:.65},{transform:'none',opacity:1}],
      {duration:240,easing:'ease-out'});
    if (viewMotion) {
      content.style.overflowX='clip';
      const motion=viewMotion;
      motion.finished.catch(()=>{}).then(()=>{
        if (viewMotion===motion) content.style.removeProperty('overflow-x');
      });
    }
  }
  if (route()==='workspace') focusWorkspaceSection();
  else {
    window.scrollTo(0,0);
    content.focus({preventScroll:true});
  }
  checkAdminRoute();
});
let frame;
window.addEventListener('resize',()=>{
  if (innerWidth>630) closeMenu();
  cancelAnimationFrame(frame);
  frame=requestAnimationFrame(drawHorizon);
});
function updateClockText() {
  const clocks = $$('[data-live-clock]');
  if (!clocks.length) return;
  const now=displayNow(),time=displayTime(clock(now));
  for (const readout of clocks) {
    if (readout.textContent === time) continue;
    readout.textContent=time;
    const dial=readout.parentElement.querySelector('.clock-dial');
    if(dial) dial.style.cssText=dialStyle(now);
  }
}
let lastDay=today();
let pcIsStale=false;
function timerStatuses() {
  return state.timers.map(t=>t.id+':'+timerState(t)).join('|');
}
setInterval(()=>{
  const day=today(),statuses=timerStatuses();
  if (day!==lastDay) {
    if (selectedDay===lastDay) selectedDay=day;
    lastDay=day;
    updateModel();
    repaint();
  }
  if (statuses!==previousTimerStatuses) {
    previousTimerStatuses=statuses;
    repaint();
  }
  $$('[data-count]').forEach(n=>{
    const timer=getTimer(n.dataset.count);
    if (!timer) return;
    const value=remaining(timer);
    n.textContent=durationStr(value);
    if (timer.end&&value%15===0&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) drawHorizon();
  });
  updateClockText();
  const stale=DashboardTime.stale(state.pc,15000);
  if (stale!==pcIsStale) { pcIsStale=stale; updateTelemetry(); }
  updateDim();
},1000);

$('#chat-wave').innerHTML=waveMarkup;
updateModel();
render();
if (workspaceSection()) {
  const initialHash=location.hash;
  // Apply focus after the browser handles the initial URL fragment.
  window.addEventListener('load',()=>requestAnimationFrame(()=>{
    if (location.hash===initialHash && document.activeElement===document.body && !$('#modal').open) focusWorkspaceSection();
  }),{once:true});
}
document.fonts.ready.then(drawHorizon);
const sync=DriftBackend.subscribe(receive,live=>{ connected=live; updateWorkspaceStatus(); });
getAccount().then(checkAdminRoute).catch(()=>{ if (!['tablet','chatgpt'].includes(route())) notice('Could not reach the dashboard server.'); });
