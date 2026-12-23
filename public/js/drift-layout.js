'use strict';
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  tasks:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m7 12 3 3 7-7"/>',
  timer:'<circle cx="12" cy="14" r="8"/><path d="M12 10v4l3 2M9 2h6m-3 0v4m6 0 2-2"/>',
  note:'<path d="M4 4h16v11l-6 5H4zM14 20v-6h6M7.5 8h9m-9 3h6"/>',
  routine:'<path d="M19 7H8a5 5 0 0 0-5 5m16-5-4-4m4 4-4 4M5 17h11a5 5 0 0 0 5-5M5 17l4 4m-4-4 4-4"/>',
  screen:'<rect x="2" y="3.5" width="20" height="14" rx="2"/><path d="M12 18v3m-4 0h8"/>',
  tablet:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M17.5 10v4"/>',
  plug:'<path d="m8 13 5-5 4 4-5 5a3 3 0 0 1-4-4ZM14 7l3-3m1 7 3-3M9 16l-5 5M11 7l7 7"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  backup:'<path d="M4 5h16v14H4zM4 10h16m-10 4h4"/>', menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',
  arrow:'<path d="M6 17 18 5M8 5h10v10"/>', right:'<path d="m9 6 6 6-6 6"/>', left:'<path d="m15 6-6 6 6 6"/>',
  back:'<path d="m10 5-7 7 7 7M4 12h17"/>', plus:'<path d="M12 5v14M5 12h14"/>',
  x:'<path d="m6 6 12 12M18 6 6 18"/>',check:'<path d="m4 12 5 5 11-11"/>',
  play:'<path d="m7 4 13 8-13 8z" fill="currentColor" stroke="none"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  edit:'<path d="m4 16 12-12 4 4L8 20l-5 1zM13 7l4 4"/>', pin:'<path d="m15 3 6 6-3 1-4 5-1 3-7-7 3-1 5-4zM9 15l-6 6"/>',
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8"/>',
  chip:'<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  sound:'<path d="M4 9h4l5-5v16l-5-5H4zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  down:'<path d="m6 10 6 6 6-6"/>', download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  wave:'<path d="M2 14h3l3-7 4 12 4-15 3 10h3"/>',
  reply:'<path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h5"/>',
  paste:'<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1" fill="var(--surface)"/><path d="M9 12h6m-6 4h4"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 17 5-5 4 4 3-4 4 4"/>',
  reset:'<path d="M4 4v6h6M4.6 9A8.2 8.2 0 1 1 5 16"/>'
};
const ic=(name,size=18)=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';
const pages={overview:['Overview','grid'],workspace:['Workspace','tasks'],appearance:['Display settings','screen'],connections:['Connections','plug'],clock:['Clock & sound','clock'],backup:['Backup','backup'],tablet:['Tablet display','tablet'],chatgpt:['ChatGPT','mic']};
const workspaceSections={tasks:'Tasks',timers:'Timers',notes:'Pinned note',routines:'Routines'};
const two=n=>String(n).padStart(2,'0');
const dayKey=d=>d.toISOString().slice(0,10);
const addDay=(d,n)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+n,12));
const dateAt=(day,time='12:00')=>new Date(day+'T'+time+'Z');
const fmt=(date,options)=>date.toLocaleDateString('en-US',{...options,timeZone:'UTC'});
const clock=d=>d.toISOString().slice(11,16);
const clockFormatKey = 'drift.clock-format';
let clockFormat = '12';
try {
  if (localStorage.getItem(clockFormatKey) === '24') clockFormat = '24';
} catch {}
function displayTime(time) {
  if (!time || clockFormat === '24') return time;
  const [hours, minutes] = time.split(':');
  const hour = Number(hours);
  return (hour % 12 || 12) + ':' + minutes + (hour < 12 ? ' AM' : ' PM');
}
const wallDate=ms=>{
  const p=DashboardTime.parts(ms);
  return dateAt(DashboardTime.day(ms),two((Number(p.hour)%12)+(p.dayPeriod==='PM'?12:0))+':'+p.minute);
};
const today=()=>DashboardTime.day(DashboardTime.now());
const displayNow=()=>wallDate(DashboardTime.now()+state.offset);
const niceDay=s=>s===today()?'Today':s===dayKey(addDay(dateAt(today()),1))?'Tomorrow':fmt(dateAt(s),{month:'short',day:'numeric'});
const durationStr=s=>s>=86400?Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h':(s>=3600?Math.floor(s/3600)+':':'')+two(Math.floor(s/60)%60)+':'+two(s%60);
const remaining=t=>t.done?0:t.end?Math.max(0,Math.ceil((t.end-DashboardTime.now())/1000)):t.left;
const timerState=t=>t.ready?'Ready':remaining(t)===0?'Finished':t.end?'Running':'Paused';
const weekday=day=>(dateAt(day).getUTCDay()+6)%7;
const period=(day,repeat)=>repeat==='weekly'?dayKey(addDay(dateAt(day),-weekday(day))):day;
const isDone=(t,d=today())=>d===today()||t.repeat==='once'?t.done:t.completed===period(d,t.repeat);
const isDue=(t,d)=>t.repeat==='once'?t.day===d:Boolean(t.time)&&(t.repeat==='daily'||t.weekday===weekday(d));

const state={tasks:[],timers:[],note:'',routines:[],calendar:{},pc:{},offset:0,
  settings:{calendar:true,tasks:true,timers:true,pc:true,privacy:false,quiet:false,from:'23:00',until:'07:00',mode:'overview',size:'normal',empty:'Your task queue is clear.'}};
let filter='all',selectedDay=today(),lastAdmin='overview';
let modalReturn=null, submitModal=null, noticeTimer;
const oldAdminLinks={
  'sec-todos':'tasks','sec-note':'notes','sec-routines':'routines','sec-timers':'timers',
  'sec-timer-list':'timers','sec-sound':'clock','sec-time':'clock','sec-cal':'connections',
  'sec-display':'appearance','sec-voice':'connections','sec-data':'backup'
};
const routeTarget=()=>{
  const hash=location.hash.slice(1);
  return Object.hasOwn(oldAdminLinks,hash)?oldAdminLinks[hash]:hash;
};
const workspaceSection=()=>{
  const target=routeTarget();
  return Object.hasOwn(workspaceSections,target)?target:null;
};
const route=()=>{
  if (workspaceSection()) return 'workspace';
  const target=routeTarget();
  if (Object.hasOwn(pages,target)) return target;
  return /^\/admin(?:\.html)?\/?$/i.test(location.pathname)?'overview':'tablet';
};
function notice(text){const n=$('#notice');n.textContent=text;n.classList.add('show');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>n.classList.remove('show'),3200);}
const act=(action,label,icon,cls='btn',data='')=>'<button type="button" class="'+cls+'" data-action="'+action+'" '+data+'>'+ (icon?ic(icon,15):'')+esc(label)+'</button>';
const smallBtn=(action,aria,icon,id='')=>'<button type="button" class="icon" aria-label="'+esc(aria)+'" title="'+esc(aria)+'" data-action="'+action+'" data-id="'+esc(id)+'">'+ic(icon,16)+'</button>';
const empty=text=>'<p class="empty">'+esc(text)+'</p>';
const head=(icon,title,extra='',{section,level='h2'}={})=>'<header class="card-head"><'+level+
  (section?' id="'+section+'-heading" tabindex="-1" data-workspace-heading':'')+'>'+ic(icon,17)+esc(title)+'</'+level+'>'+extra+'</header>';
const workspaceLabel=section=>' id="'+section+'" aria-labelledby="'+section+'-heading"';

// A continuous contour drawing, sampled at the size of each visible timer.
const horizonColors = {
  light: {
    sky: ['#7771b9', '#e5abb5', '#ffdab3'], sun: ['#fff0c8', '#ffc49e'],
    hills: [['#b292b2','#e1b5c3'], ['#937ca7','#caa0b7'], ['#78699b','#b998b5'],
      ['#565384','#9386aa'], ['#383b67','#6e6a91']],
    shade: ['#33345c','#39375ee8','#41385b50','#41385b00']
  },
  dark: {
    sky: ['#272b50', '#635677', '#b08a93'], sun: ['#f6dfb7', '#d7a29b'],
    hills: [['#615370','#796783'], ['#4c425e','#6c5b79'], ['#39384f','#58516d'],
      ['#303246','#4c4962'], ['#222739','#434155']],
    shade: ['#212438','#232439e8','#23243936','#23243900']
  }
};
function paintLandscape(canvas){
  const {width:w,height:h}=canvas.getBoundingClientRect();
  if(w<2||h<2)return;
  const scale=Math.min(devicePixelRatio||1,2);
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  const c=canvas.getContext('2d');c.scale(scale,scale);
  const dark=document.documentElement.dataset.theme==='dark';
  const colors=dark?horizonColors.dark:horizonColors.light;
  const sky=c.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,colors.sky[0]);sky.addColorStop(.64,colors.sky[1]);sky.addColorStop(1,colors.sky[2]);
  c.fillStyle=sky;c.fillRect(0,0,w,h);
  if (dark) {
    // Fixed positions keep the night sky steady as the timer advances.
    c.fillStyle='#ddd3e5';
    for (let i=0;i<23;i++) {
      const x=((i*137+47)%233)/233, y=((i*31+13)%79)/79;
      c.globalAlpha=.25+(i%4)*.12;
      c.beginPath();c.arc(w*(.34+x*.65),h*(.06+y*.4),i%5===0?1.15:.7,0,Math.PI*2);c.fill();
    }
    c.globalAlpha=1;
  }
  const t=state.timers.find(t=>t.id===canvas.dataset.landscape);
  const elapsed=t?1-Math.min(1,remaining(t)/t.seconds):0;
  const cx=w*.78,cy=h*(.30+elapsed*.23);
  const r=Math.min(h*.155,w*.085);
  const glow=c.createRadialGradient(cx,cy,r*.7,cx,cy,r*3.4);
  glow.addColorStop(0,dark?'#ffd9a836':'#fff4c969');glow.addColorStop(1,'#ffdea600');
  c.fillStyle=glow;c.fillRect(0,0,w,h);
  // Fine orbit marks stay registered to the sun as the session advances.
  c.save();
  c.strokeStyle=dark?'#efd7b68a':'#fff0ceae';c.lineWidth=.85;
  for(const orbit of [1.26,1.43]){
    c.beginPath();c.arc(cx,cy,r*orbit,-Math.PI*.98,Math.PI*.32);c.stroke();
  }
  for(let i=0;i<24;i++){
    const angle=(i/23*1.30-.98)*Math.PI;
    const outer=i%4===0?1.57:1.50;
    c.beginPath();c.moveTo(cx+Math.cos(angle)*r*1.43,cy+Math.sin(angle)*r*1.43);
    c.lineTo(cx+Math.cos(angle)*r*outer,cy+Math.sin(angle)*r*outer);c.stroke();
  }
  c.restore();
  const sun=c.createLinearGradient(0,cy-r,0,cy+r);
  sun.addColorStop(0,colors.sun[0]);sun.addColorStop(1,colors.sun[1]);
  c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.fillStyle=sun;c.fill();
  const layers=[[.51,.086,1.50],[.61,.108,2.18],[.72,.111,.03],[.82,.125,2.85],[.95,.13,4.25]];
  for(const [index,[base,amp,offset]] of layers.entries()){
    const [fill,ink]=colors.hills[index];
    const ridge=(u,k)=>h*(base+amp*Math.sin(u*5.7+offset+k*.26)+.040*Math.sin(u*14-offset+k*.5)
      +.015*Math.sin(u*28+offset*2)+k*.56);
    const edge=new Path2D();edge.moveTo(-2,h+2);
    for(let x=-2;x<=w+4;x+=3)edge.lineTo(x,ridge(x/w,0));
    edge.lineTo(w+4,h+2);edge.closePath();c.fillStyle=fill;c.fill(edge);
    c.save();c.clip(edge);c.strokeStyle=ink;c.lineWidth=.7;
    c.globalAlpha=.55;
    for(let j=0;j<19;j++){
      const k=j/19;c.beginPath();
      for(let x=-2;x<=w+4;x+=4){const y=ridge(x/w,k);if(x===-2)c.moveTo(x,y);else c.lineTo(x,y);}
      c.stroke();
    }
    c.restore();
    // Two bands of small firs add depth to the engraved contours.
    if(index>=3){
      c.fillStyle=fill;
      const trees=Math.ceil(w/(index===3?5:7));
      for(let i=0;i<trees;i++){
        const u=(i+.28*Math.sin(i*17))/trees;
        const grove=Math.sin(u*18+offset)+.5*Math.sin(u*29);
        if(grove<.16)continue;
        const x=u*w,y=ridge(u,0)+1;
        const height=(.022+.018*(1+Math.sin(i*9.7))+.024*grove)*h*(index===3?.67:1);
        c.beginPath();c.moveTo(x,y-height);
        c.lineTo(x+height*.18,y-height*.42);c.lineTo(x+height*.10,y-height*.46);
        c.lineTo(x+height*.25,y+1);c.lineTo(x-height*.25,y+1);
        c.lineTo(x-height*.1,y-height*.44);c.lineTo(x-height*.17,y-height*.40);c.fill();
      }
    }
  }
  const shade=c.createLinearGradient(0,0,w,0);
  shade.addColorStop(0,colors.shade[0]);shade.addColorStop(.26,colors.shade[1]);
  shade.addColorStop(.55,colors.shade[2]);shade.addColorStop(.74,colors.shade[3]);
  c.fillStyle=shade;c.fillRect(0,0,w,h);
}
function drawHorizon(){document.querySelectorAll('canvas[data-landscape]').forEach(paintLandscape);}
document.addEventListener('drift-theme-change',drawHorizon);
const waveMarkup=(()=>{
  const lines=[];
  for(let i=0;i<13;i++){
    const points=[];
    for(let x=0;x<=320;x+=2){
      const u=x/320,spread=Math.sin(Math.PI*u)**.72;
      const phase=(i-6)/6;
      const y=32+spread*(Math.sin(u*13.3+phase*.85)*13+phase*13*Math.cos(u*7-.8)+5*Math.sin(u*21+phase));
      points.push((x===0?'M':'L')+x+' '+y.toFixed(2));
    }
    lines.push('<path d="'+points.join(' ')+'"/>');
  }
  return '<svg class="voice-wave" viewBox="0 0 320 64" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.15">'+lines.join('')+'</svg>';
})();

function nav(){
  const current=route();
  const link=id=>'<a href="#'+id+'" '+(id===current?'aria-current="page"':'')+'>'+ic(pages[id][1],17)+'<span>'+esc(pages[id][0])+'</span>'+(id==='workspace'?'<small aria-hidden="true">'+state.tasks.filter(t=>!isDone(t)).length+'</small>':'')+'</a>';
  return [['Studio',['overview','workspace']],['Configuration',['appearance','connections','clock','backup']]].map(([label,ids])=>'<div class="nav-group"><div class="kicker">'+label+'</div>'+ids.map(link).join('')+'</div>').join('');
}
const glyphLink=(href,label)=>'<a class="more" href="#'+href+'">'+esc(label)+ic('right',14)+'</a>';
function taskRow(t,interactive=true){
  const finished=isDone(t);
  const time=displayTime(t.time);
  const when=t.repeat==='daily'&&time?time:t.day?niceDay(t.day)+(time?' · '+time:''):'Unscheduled';
  const repeat=t.repeat==='once'?'':' · '+t.repeat;
  const title=interactive?'<button class="plain title-button" data-action="edit-task" data-id="'+esc(t.id)+'">'+esc(t.title)+'</button>':'<span class="item-title">'+esc(t.title)+'</span>';
  return '<div class="task-row '+(finished?'done':'')+'"><label class="check"><input type="checkbox" data-check-task="'+esc(t.id)+'" aria-label="Complete '+esc(t.title)+'" '+(finished?'checked':'')+'><span>'+ic('check',12)+'</span></label><div class="row-copy">'+title+'<small>'+esc(when+repeat)+'</small></div><span class="priority '+t.priority.toLowerCase()+'"><i></i>'+t.priority+'</span></div>';
}
function taskCard(where){
  const tablet=where==='tablet',overview=where==='overview',workspace=where==='workspace';
  const open=state.tasks.filter(t=>!isDone(t)).length;
  const button=tablet?'<span class="small">'+open+' open</span>':act('new-task','New task','plus','btn sm');
  const bar=tablet?'':'<div class="filters" role="group" aria-label="Filter tasks">'+['all','open','done'].map(key=>'<button data-action="filter" data-value="'+key+'" aria-pressed="'+(key===filter)+'">'+({all:'All',open:'Open',done:'Done'}[key])+'</button>').join('')+'</div>';
  const list=state.tasks.filter(t=>tablet||filter==='all'||(filter==='done')===isDone(t));
  const rows=overview?list.slice(0,4):list;
  return '<section class="card queue"'+(workspace?workspaceLabel('tasks'):'')+'>'+
    head('tasks',tablet?'My tasks':workspace?'Tasks':'Task queue',button,workspace?{section:'tasks'}:undefined)+bar+
    '<div class="task-rows">'+(rows.map(t=>taskRow(t,!tablet)).join('')||empty(tablet?state.settings.empty||'All caught up.':'No tasks in this view.'))+'</div>'+
    (tablet?'':'<div class="card-foot"><span>'+state.tasks.filter(isTask=>isDone(isTask)).length+' of '+state.tasks.length+' complete</span>'+
      (overview?glyphLink('tasks','Manage tasks'):'')+'</div>')+'</section>';
}
function noteCard(full=false,tablet=false){
  const content=full?'<form data-form="note"><label for="note">Note on the tablet</label><textarea id="note" name="note" maxlength="1000" rows="5">'+esc(state.note)+'</textarea><div class="form-foot"><button class="btn primary">Save note</button></div></form>':'<p class="note-text">'+esc(state.note||'No pinned note yet.')+'</p>';
  return '<section class="card note-card"'+(full?workspaceLabel('notes'):'')+'>'+
    head('pin','Pinned note',full||tablet?'':smallBtn('edit-note','Edit pinned note','edit'),full?{section:'notes'}:undefined)+content+'</section>';
}
function routineCard(r,tablet=false,workspace=false){
  const count=r.items.filter(it=>it.done).length;
  const rows=r.items.map(i=>'<label class="step"><input type="checkbox" data-step="'+esc(i.id)+'" data-parent="'+esc(r.id)+'" '+(i.done?'checked':'')+'><span>'+esc(i.text)+'</span></label>').join('');
  return '<section class="card routine-card">'+head('routine',r.name,tablet?'':smallBtn('edit-routine','Edit '+r.name,'edit',r.id),workspace?{level:'h3'}:undefined)+'<p class="small">'+esc(r.repeat==='weekly'?'Weekly':'Daily')+' reset · '+count+' / '+r.items.length+' complete</p><div class="step-list">'+rows+'</div></section>';
}
const title=(name,extra='')=>'<div class="page-title"><h1>'+esc(name)+'</h1>'+extra+'</div>';
const option=(value,label,current)=>'<option value="'+esc(value)+'" '+(value===current?'selected':'')+'>'+esc(label)+'</option>';
const field=(label,name,input)=>'<label class="field"><span>'+esc(label)+'</span>'+input+'</label>';
const toggle=(key,title,detail='',object=state.settings)=>'<label class="setting"><span><b>'+esc(title)+'</b>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span><input class="switch" type="checkbox" name="'+key+'" '+(object[key]?'checked':'')+'></label>';
function appearance(){
  const s=state.settings;
  const theme = typeof DriftTheme === 'undefined' ? 'system' : DriftTheme.preference;
  const deviceTheme = '<label class="card device-appearance"><span>Theme on this device</span><select id="device-theme">'+
    option('system','Use device setting',theme)+option('light','Light',theme)+option('dark','Dark',theme)+'</select></label>';
  return title('Display settings',glyphLink('tablet','Preview tablet'))+deviceTheme+'<form data-form="appearance" class="settings-grid"><section class="card">'+head('screen','Layout')+'<div class="form-stack">'+field('Display mode','mode','<select name="mode">'+option('overview','Overview',s.mode)+option('focus','Focus on today and timers',s.mode)+'</select>')+field('Text size','size','<select name="size">'+option('normal','Normal',s.size)+option('large','Large',s.size)+'</select>')+field('Empty task message','empty','<input name="empty" maxlength="120" value="'+esc(s.empty)+'">')+'</div></section><section class="card">'+head('grid','Visible panels')+[['calendar','Calendar timeline'],['tasks','Task list'],['timers','Timers'],['pc','PC stats']].map(([key,name])=>toggle(key,name)).join('')+'</section><section class="card wide">'+head('clock','Privacy & quiet hours')+toggle('privacy','Hide calendar titles and locations')+toggle('quiet','Dim the tablet during quiet hours')+'<div class="field-pair">'+field('Dim from','from','<input type="time" name="from" required value="'+s.from+'">')+field('Until','until','<input type="time" name="until" required value="'+s.until+'">')+'</div></section><div class="wide"><button class="btn primary">Save display settings</button></div></form>';
}
function connections(){
  const calendar=state.calendar;
  const voiceSetup=serverVoiceEnabled()?'Open the voice panel and select Start voice. Enable the wake phrase to start a conversation by speaking.':'Open ChatGPT in a new tab, select Voice, then start speaking.';
  const calendarStatus=calendar.error||(calendar.configured
    ? (DashboardTime.stale(calendar,20*60000)?'Calendar connected. Waiting for a fresh update.':'Your calendar is connected to the tablet timeline.')
    : 'Connect a private ICS calendar to the tablet timeline.');
  return title('Connections')+'<div class="settings-grid"><div class="admin-stack">'+
    '<section class="card">'+head('calendar','Calendar feed')+'<p class="body-copy">'+esc(calendarStatus)+'</p>'+
    act('calendar-settings',calendar.configured?'Edit calendar feed':'Connect calendar',calendar.configured?'edit':'plus','btn')+'</section>'+
    '<section class="card">'+head('chip','PC agent')+
    '<p class="body-copy">The tablet shows CPU, GPU, memory and storage readings from your configured PC agent.</p></section>'+
    '</div><section class="card">'+head('mic','ChatGPT Voice')+'<p class="body-copy">'+voiceSetup+'</p>'+voiceLink()+
    '<details class="voice-help" id="voice-help"><summary id="voice-help-summary">Tablet voice setup</summary><p><strong>Android kiosk</strong> · Enable Start with Voice in the ChatGPT app. The dashboard launcher or Fully Kiosk can open the app from the panel.</p><p><strong>iPad</strong> · Create a shortcut named Dashboard Voice with the Start voice conversation action in ChatGPT.</p><p><strong>Wake phrase</strong> · Enable it in the ChatGPT panel on a supported device. Wake recognition runs on the tablet.</p></details></section></div>';
}
const serverVoiceEnabled=()=>typeof DriftServerVoice !== 'undefined' && DriftServerVoice.enabled();
function voiceLink(){
  if (serverVoiceEnabled()) {
    return '<a class="btn" href="#chatgpt">Open voice panel '+ic('arrow',14)+'</a>';
  }
  return '<a class="btn" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT '+ic('arrow',14)+'</a>';
}
function clockPage(){
  const now=displayNow();
  const format=field('Time format on this device','clock-format','<select id="clock-format">'+
    option('12','12-hour (AM/PM)',clockFormat)+option('24','24-hour',clockFormat)+'</select>');
  return title('Clock & sound')+'<div class="settings-grid"><section class="card">'+head('clock','Tablet clock')+'<strong class="clock-preview" data-live-clock>'+displayTime(clock(now))+'</strong>'+format+'<form data-form="clock">'+field('Set display date and time','datetime','<input type="datetime-local" name="datetime" required value="'+dayKey(now)+'T'+clock(now)+'">')+'<p class="small">Timers continue to follow real time.</p><div class="form-foot"><button class="btn primary">Set clock</button>'+act('clock-reset','Use real time','','btn')+'</div></form></section><section class="card">'+head('sound','Alarm sound')+'<p class="body-copy">Play the built-in chime on this device to check the alarm volume.</p>'+act('sound','Test chime','play','btn')+'</section></div>';
}
function backup(){
  return title('Backup')+'<section class="card narrow">'+head('backup','Dashboard backup')+'<p class="body-copy">Export tasks, timers, notes, routines and display settings as JSON. Restoring a backup replaces the saved dashboard data.</p><div class="form-foot">'+act('export','Export JSON','download','btn primary')+act('import','Restore JSON','backup','btn')+'</div><input type="file" id="import-file" accept=".json,application/json" hidden></section>';
}
function workspace(){
  const links=Object.entries(workspaceSections).map(([id,label])=>
    '<a class="btn sm" href="#'+id+'"'+(id===workspaceSection()?' aria-current="location"':'')+'>'+label+'</a>').join('');
  const timers=state.timers.filter(t=>!t.placeholder).map(t=>timerCard(t,'managed')).join('');
  const routines=state.routines.map(r=>routineCard(r,false,true)).join('');
  return title('Workspace')+'<nav class="workspace-links" aria-label="Workspace sections">'+links+'</nav>'+
    '<div class="settings-grid workspace-grid"><div class="admin-stack">'+taskCard('workspace')+
    '<section class="admin-stack"'+workspaceLabel('timers')+'>'+
    head('timer','Timers',act('new-timer','New timer','plus','btn sm'),{section:'timers'})+
    (timers||empty('Create a timer for a duration or target date.'))+'</section></div>'+
    '<div class="admin-stack">'+noteCard(true)+'<section class="admin-stack"'+workspaceLabel('routines')+'>'+
    head('routine','Routines',act('new-routine','New routine','plus','btn sm'),{section:'routines'})+
    (routines||empty('Add your first checklist.'))+'</section></div></div>';
}
function content(id){
  switch(id){
    case 'overview':return overview();
    case 'workspace':return workspace();
    case 'appearance':return appearance();case 'connections':return connections();case 'clock':return clockPage();case 'backup':return backup();case 'tablet':return tablet();
  }
}

function timerCard(t,mode){
  const scenic=mode==='tablet'||mode==='managed';
  const status=timerState(t);
  const label={Running:'Pause',Paused:'Resume',Finished:'Restart',Ready:'Start timer'}[status];
  const buttons=act('toggle-timer',label,status==='Running'?'pause':'play','btn timer-button','data-id="'+esc(t.id)+'"')+smallBtn('reset-timer','Reset '+t.name,'reset',t.id);
  const quick=t.focus;
  const presets=[[1500,'Focus · 25 min'],[2700,'Deep work · 45 min'],[300,'Break · 5 min']];
  if(!presets.some(([seconds])=>seconds===t.seconds))presets.push([t.seconds,'Custom · '+durationStr(t.seconds)]);
  const preset=quick?'<select class="preset" aria-label="Focus duration" data-preset="'+esc(t.id)+'" '+(!t.ready?'disabled':'')+'>'+presets.map(([seconds,name])=>option(String(seconds),name,String(t.seconds))).join('')+'</select>':'<span class="duration">'+durationStr(t.seconds)+' session</span>';
  const title=quick&&t.name==='Studio focus'?'Focus timer':t.name;
  return '<section class="card timer-card '+(scenic?'scenic':'')+'" data-timer="'+esc(t.id)+'" style="--timer-accent:'+t.color+'">'+
    (scenic?'<canvas aria-hidden="true" data-landscape="'+esc(t.id)+'"></canvas>':'')+
    '<div class="timer-inner">'+head('timer',title,mode==='managed'&&!t.placeholder?smallBtn('edit-timer','Edit '+t.name,'edit',t.id):'',mode==='managed'?{level:'h3'}:undefined)+
    '<strong class="digits" data-count="'+esc(t.id)+'" role="timer" aria-label="Time remaining">'+durationStr(remaining(t))+'</strong><div class="preset-line">'+preset+'</div>'+
    '<div class="timer-bottom">'+buttons+'<span class="timer-state" data-state="'+status+'" data-timer-status="'+esc(t.id)+'">'+status+'</span></div></div></section>';
}
const eventsForDay=day=>{
  const calendar=(state.calendar.upcoming||[]).filter(event=>
    DashboardTime.day(event.startMs)<=day&&DashboardTime.day(Math.max(event.startMs,event.endMs-1))>=day
  ).map(event=>({
    time:event.allDay?'':DashboardTime.day(event.startMs)===day?clock(wallDate(event.startMs)):'00:00',
    name:event.summary,detail:event.location||'Calendar',kind:'Event'
  }));
  const tasks=state.tasks.filter(t=>isDue(t,day)).map(t=>({
    time:t.time,name:t.title,detail:t.priority+' priority',kind:isDone(t,day)?'Done':'Task',task:t
  }));
  return [...calendar,...tasks].sort((a,b)=>a.time.localeCompare(b.time));
};
function agenda(){
  const day=dateAt(selectedDay),list=eventsForDay(selectedDay);
  const weekStart=addDay(day,-((day.getUTCDay()+6)%7));
  const days=Array.from({length:7},(_,i)=>addDay(weekStart,i)).map(d=>{
    const key=dayKey(d);
    return '<button type="button" class="day" data-day="'+key+'" aria-label="'+fmt(d,{weekday:'long',month:'long',day:'numeric',year:'numeric'})+'" '+(key===today()?'aria-current="date"':'')+' aria-pressed="'+(key===selectedDay)+'"><small>'+fmt(d,{weekday:'short'})+'</small><b>'+d.getUTCDate()+'</b></button>';
  }).join('');
  const entries=list.map((e,i)=>'<li><button type="button" class="line-entry '+(e.kind==='Done'?'done ':'')+(e.kind==='Event'?'calendar-event':'scheduled-task')+'" data-entry="'+i+'" aria-haspopup="dialog"><span class="entry-top"><time>'+esc(displayTime(e.time)||'All day')+'</time><em>'+e.kind+'</em></span><span class="track"><i></i></span><b>'+esc(e.name)+'</b><small>'+esc(e.detail)+'</small></button></li>').join('');
  const dateHead='<div class="week-head"><span>'+fmt(day,{month:'long',year:'numeric'})+'</span><div class="week-actions">'+smallBtn('day-prev','Previous week','left')+act('today','Today','','today-link')+smallBtn('day-next','Next week','right')+'</div></div>';
  return '<section class="card agenda">'+head('calendar','Dayline','<span class="small">'+list.length+' '+(list.length===1?'entry':'entries')+'</span>')+'<div class="agenda-body"><div class="date-picker">'+dateHead+'<div class="week">'+days+'</div></div><div class="day-schedule">'+(list.length?'<ol class="timeline">'+entries+'</ol>':empty('Nothing scheduled for this day.'))+'</div></div></section>';
}
const pcHistory={CPU:[],GPU:[],RAM:[],Disk:[]};
function telemetry(){
  const pc=state.pc,disk=pc.disks?.[0];
  const temperature=value=>Number.isFinite(value)?Math.round(value)+'°C':'—';
  const data=[
    ['CPU',pc.cpu,temperature(pc.cpuTemp)],
    ['GPU',pc.gpu,temperature(pc.gpuTemp)],
    ['RAM',pc.ram,'Memory usage'],
    ['Disk',disk?.pct,disk&&Number.isFinite(disk.freeGb)?disk.freeGb+' GB free':disk?.mount||'—']
  ];
  const connection=!pc.updatedAt?'Waiting for agent':DashboardTime.stale(pc,15000)?'Last reported':'Live';
  return '<section class="card pc">'+head('chip','PC stats','<span class="small agent-status" data-live="'+(connection==='Live')+'">'+connection+'</span>')+'<div class="metrics">'+data.map(([name,value,caption])=>{
    const samples=pcHistory[name],series=samples.length===1?[samples[0],samples[0]]:samples;
    const min=Math.min(...series)-3,max=Math.max(...series)+2;
    const pts=series.map((v,i)=>(i*100/(series.length-1)).toFixed(1)+','+(25-23*(v-min)/(max-min)).toFixed(1)).join(' ');
    const reading=Number.isFinite(value)?Math.round(value)+'<i>%</i>':'—';
    const chart=pts?'<polygon points="0,28 '+pts+' 100,28" fill="currentColor" opacity=".10"/><polyline points="'+pts+'" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/>':'';
    return '<div class="metric"><span>'+name+'</span><b>'+reading+'</b><svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">'+chart+'</svg><small>'+esc(caption)+'</small></div>';
  }).join('')+'</div></section>';
}
// Evening Crest uses the gallery's 360 × 210 drawing. Build its resting paths once.
const eveningCrestArt = (() => {
  const threads = [];
  for (let row = 0; row < 13; row++) {
    const k = 2 * row / 12 - 1;
    const path = [];
    for (let i = 0; i <= 72; i++) {
      const u = i / 72;
      const spread = Math.sin(Math.PI * u * .91) ** .72;
      const ridge = 68 - 19*u + spread * (15.4*Math.sin(13.3*u + .85*k)
        + 16*k*Math.cos(7*u - .8) + 6*Math.sin(21*u + k));
      const x = 104 + 262*u;
      const y = 30 + 1.43*ridge + 19*(1-u);
      path.push((i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2));
    }
    threads.push(`<path d="${path.join(' ')}" stroke="url(#crest-ink)" stroke-width="${row % 4 === 0 ? 1.05 : .82}"/>`);
  }
  return `<div class="sunset" aria-hidden="true">
    <svg class="sun-disc" viewBox="0 0 100 100" focusable="false">
      <defs><linearGradient id="crest-sun" x1=".2" y1="0" x2=".7" y2="1">
        <stop offset="0" stop-color="#f8e1b4"/><stop offset=".58" stop-color="#f0c7a6"/><stop offset="1" stop-color="#dca69a"/>
      </linearGradient></defs>
      <circle cx="50" cy="50" r="49.3" fill="url(#crest-sun)"/>
      <path d="M-5 54a55.2 55.2 0 0 1 75-55m5 2a55 55 0 0 1 29 45" fill="none" stroke="#dec7b6" stroke-opacity=".40" stroke-width="1" vector-effect="non-scaling-stroke"/>
      <circle cx="18.3" cy="5.4" r="1.35" fill="#e6c4ac" opacity=".62"/>
      <path d="m16.5 2.5-2-3" stroke="#e6c4ac" stroke-width="1" opacity=".52"/>
    </svg>
    <svg class="threads" viewBox="0 0 360 210" preserveAspectRatio="none" focusable="false">
      <defs><linearGradient id="crest-ink" gradientUnits="userSpaceOnUse" x1="104" y1="0" x2="366" y2="0">
        <stop offset="0" stop-color="#9e91b8" stop-opacity="0"/>
        <stop offset=".33" stop-color="#c0b1d7" stop-opacity=".25"/>
        <stop offset=".72" stop-color="#d1c1e4" stop-opacity=".82"/>
        <stop offset="1" stop-color="#bfb1d7" stop-opacity=".72"/>
      </linearGradient></defs>
      ${threads.join('')}
    </svg>
  </div>`;
})();

function voiceCard(){
  const enabled=serverVoiceEnabled();
  const copy=enabled?'Talk through ChatGPT on Latitude.':'Select Voice in ChatGPT to talk.';
  const shortcut=enabled?'':'<a class="panel-shortcut" href="#chatgpt">View panel '+ic('right',14)+'</a>';
  const actions = voiceLink() + shortcut;
  // Keep the row's original intrinsic size across capability, text-size and wrap changes.
  // These inert labels use the dashboard's own sizing rules and have no link destinations.
  const footprint = document.createElement('template');
  footprint.innerHTML = actions;
  for (const label of footprint.content.children) {
    label.removeAttribute('href');
    label.removeAttribute('target');
    label.removeAttribute('rel');
  }
  return `<section class="card voice crest-slot" aria-labelledby="crest-title">
    <div class="crest">${eveningCrestArt}<div class="crest-content">
      <span class="emblem" aria-hidden="true">${ic('mic',15)}</span>
      <div class="copy"><h2 id="crest-title">ChatGPT Voice</h2><p>${copy}</p></div>
      <div class="voice-shortcuts">${actions}</div>
    </div></div>
    <div class="crest-footprint" aria-hidden="true" inert>
      <div class="signal-plot"></div>${head('mic','ChatGPT Voice')}<p>${copy}</p>
      <div class="voice-shortcuts">${footprint.innerHTML}</div>
    </div>
  </section>`;
}
const dialStyle=d=>'--hour-angle:'+((d.getUTCHours()%12)*30+d.getUTCMinutes()/2)+'deg;--minute-angle:'+(d.getUTCMinutes()*6)+'deg';
function tablet(){
  const s=state.settings,full=s.mode==='overview';
  const now=displayNow();
  const mast='<header class="mast"><div><p class="eyebrow">Studio tablet</p><h1>'+fmt(now,{weekday:'long'})+', <span>'+fmt(now,{month:'long',day:'numeric'})+'</span></h1></div><div class="time-now"><i class="clock-dial" aria-hidden="true" style="'+dialStyle(now)+'"></i><small>Display time</small><time data-live-clock>'+displayTime(clock(now))+'</time></div></header>';
  const [first,...other]=state.timers;
  const focus=first&&s.timers?timerCard(first,'tablet'):'';
  const bottom=[s.tasks&&taskCard('tablet'),s.pc&&full&&telemetry()].filter(Boolean);
  const extras=[s.timers&&other.map(t=>timerCard(t,'tablet')).join(''),full&&state.note&&noteCard(false,true),full&&state.routines.map(r=>routineCard(r,true)).join('')].filter(Boolean);
  return mast+'<div class="tablet-grid '+(s.size==='large'?'large':'')+'"><div class="feature-row '+(focus?'':'solo')+'">'+focus+voiceCard()+'</div>'+(s.calendar?agenda():'')+
    (bottom.length?'<div class="bottom-row '+(bottom.length===1?'solo':'')+'">'+bottom.join('')+'</div>':'')+
    (extras.length?'<div class="extras">'+extras.join('')+'</div>':'')+'</div>';
}
function overview(){
  const now=wallDate(DashboardTime.now()),open=state.tasks.filter(t=>!isDone(t)).length;
  const running=state.timers.filter(t=>timerState(t)==='Running').length;
  const count=(n,label,to,icon)=>'<a class="summary" href="#'+to+'"><span class="summary-icon">'+ic(icon,20)+'</span><span><b>'+n+'</b><small>'+label+'</small></span>'+ic('right',14)+'</a>';
  const cards=count(open,open===1?'Open task':'Open tasks','tasks','tasks')+count(running,running===1?'Running timer':'Running timers','timers','timer')+count(state.routines.length,state.routines.length===1?'Routine':'Routines','routines','routine');
  return '<header class="admin-mast"><p class="eyebrow">'+fmt(now,{weekday:'long',month:'long',day:'numeric',year:'numeric'})+'</p><h1>Studio overview</h1></header>'+
    '<div class="summaries">'+cards+'</div><div class="admin-board"><div class="admin-stack">'+taskCard('overview')+noteCard()+
    '</div><div class="admin-stack">'+preview()+(state.routines[0]?routineCard(state.routines[0]):'')+'</div></div>';
}
function preview(){
  const timer=state.settings.timers?state.timers[0]:null;
  const now=displayNow();
  const entries=state.settings.calendar?eventsForDay(today()):[];
  const upcoming=entries.filter(e=>e.time>=clock(wallDate(DashboardTime.now()))&&e.kind!=='Done');
  const slice=upcoming.length?upcoming.slice(0,2):entries.slice(-2);
  const sample=slice.length?'<div class="mini-agenda"><span class="eyebrow">'+(upcoming.length?'Coming up':'Last on today’s schedule')+'</span>'+slice.map(e=>'<div><time>'+esc(displayTime(e.time)||'All day')+'</time><span>'+esc(e.name)+'</span></div>').join('')+'</div>':'';
  return '<section class="card preview">'+head('tablet','Tablet preview')+'<a class="preview-face" aria-label="Open full tablet preview" href="#tablet"><canvas data-landscape="'+esc(timer?.id)+'" aria-hidden="true"></canvas><span class="preview-label">'+ic(timer?'timer':'clock',14)+esc(timer?timer.name:'Display time')+'</span><b '+(timer?'data-count="'+esc(timer.id)+'"':'data-live-clock')+'>'+ (timer?durationStr(remaining(timer)):displayTime(clock(now)))+'</b></a>'+sample+'<div class="preview-foot"><span>'+esc(state.settings.calendar?entries.length+' scheduled today':'Calendar hidden')+'</span>'+glyphLink('tablet','Open display')+'</div></section>';
}
