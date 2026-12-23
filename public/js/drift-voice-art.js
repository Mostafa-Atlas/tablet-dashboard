/* Drift voice artwork. Only scalar envelopes and phase weights live here. */
const DriftVoiceArt = (() => {
  const card = document.getElementById('voice-card');
  const sky = card?.querySelector('.chat-voice-art');
  const sun = sky?.querySelector('.chat-sun');
  const wave = sky?.querySelector('#chat-wave svg');
  if (!sun || !wave) return null;

  const paths = [...wave.querySelectorAll('path')];
  if (paths.length !== 13) return null;
  const ns = 'http://www.w3.org/2000/svg';
  function svgNode(name, attributes, parent) {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  }
  sky.dataset.driftSky = '';
  wave.setAttribute('viewBox', '0 0 800 100');
  const paint = svgNode('linearGradient', {id:'drift-voice-ink', x1:'0', x2:'1', gradientUnits:'objectBoundingBox'}, svgNode('defs', {}, wave));
  const inks = [0, .42, .76, 1].map(offset => svgNode('stop', {offset}, paint));
  paths.forEach((path, i) => {
    path.setAttribute('stroke', 'url(#drift-voice-ink)');
    path.setAttribute('opacity', String(.64 + .31 * (1 - Math.abs(i - 6) / 8)));
  });

  const dial = svgNode('svg', {class:'solar-dial', viewBox:'0 0 100 100', 'aria-hidden':'true'}, sun);
  const arc = 'M-6 56 A56.3 56.3 0 1 1 100.2 75.6';
  svgNode('path', {class:'solar-guide', d:arc, 'stroke-dasharray':'1 3 40 4 62 5 70 4 15 4'}, dial);
  const trace = svgNode('path', {class:'solar-trace', d:arc, pathLength:'100'}, dial);
  const index = svgNode('g', {class:'solar-index'}, dial);
  svgNode('circle', {cx:50, cy:-6.2, r:1.8}, index);
  svgNode('line', {x1:50,y1:-10,x2:50,y2:-13}, index);

  const phases = ['idle','listening','user','thinking','assistant'];
  const weights = [1,0,0,0,0];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = x => Math.max(0, Math.min(1, x));
  const {sin, cos, exp, abs, PI} = Math;
  const inkPalette = [
    [[167,155,199],[196,181,224],[205,190,226],[187,173,216]],
    [[156,146,192],[188,181,229],[215,202,233],[191,179,225]],
    [[175,152,233],[208,193,255],[233,218,255],[191,169,232]],
    [[161,145,193],[197,179,216],[244,209,181],[198,175,210]],
    [[200,159,197],[236,187,177],[255,224,181],[237,187,171]]
  ];
  let phase = 'idle', requestedAt = 0, handoffUntil = 0;
  let visible = true, raf = 0, t = 0, lastDraw = 0, historyClock = 0;
  const makeChannel = () => ({level:0, smoothed:0, stamp:-Infinity, history:new Float32Array(32)});
  const mic = makeChannel(), reply = makeChannel();

  // Sampled in the artwork's coordinates. Idle uses the live panel's original wave equation.
  const points = Array.from({length:81}, (_, i) => {
    const u = i / 80;
    return {u, spread:sin(PI*u*.91)**.72, reach:Math.hypot(u-.68,.045)-.045, well:exp(-(((u-.68)/.19)**2)),
      x:(i*10)+' ', micLag:Math.round(14*u), replyLag:Math.round(28*abs(u-.68)), mic:0, reply:0};
  });
  const resting = paths.map((_, i) => points.map(({u,spread}) => {
    const k = (i-6)/6;
    return 68-19*u + spread*(15.4*sin(u*13.3+k*.85)+k*16*cos(u*7-.8)+6*sin(u*21+k));
  }));

  function draw() {
    const [idle, listen, user, think, answer] = weights;
    const m = reduce.matches ? .55 : mic.smoothed;
    const r = reduce.matches ? .58 : reply.smoothed;
    const time = reduce.matches ? .8 : t;
    for (const p of points) {
      p.mic = reduce.matches ? m : .55*mic.history[p.micLag]+.45*m;
      p.reply = reduce.matches ? r : .77*reply.history[p.replyLag]+.23*r;
    }
    paths.forEach((path, row) => {
      const k = (row-6)/6;
      let d = '';
      for (let i=0; i<points.length; i++) {
        const {u, spread, reach, well, mic:a, reply:b, x} = points[i];
        const base = resting[row][i];
        let y = idle*base;
        if (listen>.0001) {
          y += listen*(base + spread*(2.8*sin(8*u-time*.57+k*.4) + 1.8*k*cos(6*u+time*.32)));
        }
        if (user>.0001) {
          // Positive phase velocity carries short folds from the left bank into the solar dial.
          const travel = u*15.5-time*(2.8)+k*.78;
          y += user*(65-19*u + spread*((10+16*a)*sin(travel) + (4+7*a)*sin(22*u-time*3.6+k)
            + k*(9+13*a)*cos(u*7-time*.75))*(1-.53*well));
        }
        if (think>.0001) {
          // Thirteen threads draw nearly level at the disc, then fan out on the far bank.
          y += think*(65-13*u-17*well + spread*(3*sin(8*u+time*.55)
            + k*(3+8*(1-well)) + k*3*sin(u*7-time*.36)));
        }
        if (answer>.0001) {
          // Mirrored distance makes longer crests radiate away from the source on both banks.
          const travel = reach*13.4-time*2.55;
          y += answer*(63-6*u - well*7 + spread*((11+25*b)*sin(travel+k*.82)
            + (4+6*b)*cos(travel*1.65+k*.75) + k*(8+9*b)*cos(reach*7-time*.6)));
        }
        d += (i?'L':'M')+x+y.toFixed(2);
      }
      path.setAttribute('d',d);
    });
    inks.forEach((stop, j) => {
      const rgb = [0,1,2].map(c => Math.round(weights.reduce((sum,w,i)=>sum+w*inkPalette[i][j][c],0)));
      stop.setAttribute('stop-color','rgb('+rgb.join(',')+')');
    });
    const style = sky.style;
    style.setProperty('--solar-scale', (1+.013*listen*sin(time*.65)-user*(.025+.06*m)+think*.012+answer*(.035+.13*r)).toFixed(3));
    style.setProperty('--solar-light', (.025*listen+.06*user*m+.09*think+answer*(.10+.14*r)).toFixed(3));
    style.setProperty('--band-opacity', (.17+.23*user+.23*think+.52*answer).toFixed(3));
    style.setProperty('--ring-opacity', (.21+.15*listen+.12*user+.32*think+.21*answer).toFixed(3));
    style.setProperty('--tick-opacity', (.33+.15*listen+.3*user+.6*think+.5*answer).toFixed(3));
    const hand = (1-cos(time*1.55))/2;
    const angle = -35*idle+listen*(-28+3*sin(time*.65))+user*(-55+49*m)+think*(-74+139*hand)+answer*(36+39*r);
    index.setAttribute('transform','rotate('+angle.toFixed(2)+' 50 50)');
    trace.setAttribute('stroke-dasharray',(4*idle+8*listen+user*(8+23*m)+think*(12+50*hand)+answer*(26+28*r)).toFixed(2)+' 100');
    trace.setAttribute('opacity',(.3+.25*user+.55*think+.48*answer).toFixed(2));
  }

  function updateChannel(channel, now, dt) {
    const target = now-channel.stamp < 120 ? channel.level : 0;
    const tau = target > channel.smoothed ? .045 : .17;
    channel.smoothed += (target-channel.smoothed)*(1-exp(-dt/tau));
  }
  function schedule() {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const elapsed = now - lastDraw;
    if (!reduce.matches && elapsed < 1000/32) { schedule(); return; }
    const dt = Math.min(.08, Math.max(.001,elapsed/1000));
    lastDraw = now;
    t += dt;
    const target = !reduce.matches && now < handoffUntil ? 'thinking' : phase;
    const mix = reduce.matches ? 1 : 1-exp(-dt/.14);
    let settling = false;
    for (let i=0;i<weights.length;i++) {
      const goal = +(phases[i] === target);
      weights[i] += (goal-weights[i])*mix;
      if (abs(goal-weights[i]) < .0004) weights[i] = goal;
      else settling = true;
    }
    updateChannel(mic,now,dt); updateChannel(reply,now,dt);
    historyClock += dt;
    while (historyClock>=.04) {
      for (const ch of [mic,reply]) {
        ch.history.copyWithin(1,0,-1);
        ch.history[0] = ch.smoothed;
      }
      historyClock -= .04;
    }
    draw();
    if (!reduce.matches && (phase !== 'idle' || settling)) schedule();
  }
  function setPhase(next) {
    if (!phases.includes(next) || next===phase) return;
    const now = performance.now();
    const gather = phase==='thinking' ? Math.max(0,340-(now-requestedAt)) : 270;
    handoffUntil = next==='assistant' ? now+gather : 0;
    requestedAt = now;
    phase = sky.dataset.voicePhase = next;
    if (next==='idle') for (const ch of [mic,reply]) {
      ch.level=ch.smoothed=0; ch.history.fill(0); ch.stamp=-Infinity;
    }
    schedule();
  }
  function level(channel, amplitude) {
    const ch = channel==='user' ? mic : channel==='assistant' ? reply : null;
    if (!ch || !Number.isFinite(amplitude)) return;
    ch.level=clamp(amplitude); ch.stamp=performance.now();
  }
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    if (visible) schedule();
  }).observe(sky);
  reduce.addEventListener('change', schedule);
  document.addEventListener('visibilitychange',schedule);
  sky.dataset.voicePhase = phase;
  draw();
  return {setPhase, level};
})();

/* One controller per native voice session. Playback levels are emitted when a
   frame is consumed by the worklet, so queued network audio never leads the art. */
function createDriftVoiceTurn() {
  if (!DriftVoiceArt) return null;
  let ready=false, waiting=false, finishing=false, closed=false, playing=false;
  let lastMic=-Infinity, releaseTimer=0;
  const art=DriftVoiceArt;
  function fromRms(rms) {
    return Math.max(0,Math.min(1,(20*Math.log10(Math.max(1e-8,rms))+55)/35));
  }
  function rest() { art.setPhase(finishing?'idle':'listening'); }
  function event(type) {
    if (closed) return;
    if (type==='ready') {ready=true;rest();}
    if (type==='input' && !finishing) {waiting=false;if (!playing && performance.now()-lastMic>260) rest();}
    if (type==='heard' || type==='lookup' || type==='finish') {
      if (type==='finish') finishing=true;
      waiting=true;
      if (!playing) art.setPhase('thinking');
    }
    if (type==='speechUnavailable') {
      clearTimeout(releaseTimer); playing=false; waiting=false;
      rest();
    }
  }
  function microphone(frame) {
    if (!ready || closed || finishing || playing || waiting || !(frame instanceof ArrayBuffer) || frame.byteLength!==3840) return;
    const samples=new Int16Array(frame);
    let power=0;
    for (const s of samples) power+=s*s;
    const level=fromRms(Math.sqrt(power/samples.length)/32768);
    art.level('user',level);
    const now=performance.now();
    if (level>.25) {lastMic=now;art.setPhase('user');}
    else if (now-lastMic>260) rest();
  }
  function playback(rms) {
    if (closed || !Number.isFinite(rms)) return;
    const level=fromRms(rms);
    art.level('assistant',level);
    if (level<.09) return;
    playing=true; waiting=false;
    art.setPhase('assistant');
    clearTimeout(releaseTimer);
    releaseTimer=setTimeout(()=>{playing=false;if(!closed) { if(waiting) art.setPhase('thinking'); else rest(); }},480);
  }
  function stop() {
    closed=true; clearTimeout(releaseTimer); art.setPhase('idle');
  }
  return {event,microphone,playback,stop};
}
