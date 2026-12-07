// Browser-only mixing room wiring. No business backend: every byte is produced
// by the same pure modules the node tests exercise.
import {BLOCK,encodeWav,parseWav,noteStarts,fullPeak,equalSamples,subtractTracks,sumTracks,waveformHash} from './pcm.mjs';
import {emptyRegistry,addCandidate,addReordered,audiblePairs} from './candidates.mjs';
import {createMix,receiverPackage,rebuildFromPackage} from './mixer.mjs';
import {beginSession,survivingPairs,feasiblePlans,adoptPlan,lockPlan,openWindow,rejudge,noSolutionInfo,resumeSession} from './windows.mjs';
import {mountMonitor,stageArrival,rebuildTargets,importWitness,verifyWitness,signedWave} from './monitor.mjs';
import {prescribedScenario} from './scenario.mjs';
import {saveDesk,openDesk,savePackage,openPackage,saveSession,openSession} from './archive.mjs';

const $=id=>document.getElementById(id);
const state={
  left:emptyRegistry('left'),right:emptyRegistry('right'),
  mix:null,pkg:null,session:null,
  caps:{maxWindows:8,maxBells:8},
  monitor:null,monitorArrivals:[],
  status:'',
};
const say=m=>{state.status=m;$('mix-status').textContent=m;};
const fail=e=>say(e?.message||String(e));
const act=fn=>{try{fn();render();}catch(e){fail(e);}};

function download(filename,buffer,mime='audio/wav'){
  const url=URL.createObjectURL(new Blob([buffer],{type:mime}));
  const a=document.createElement('a');a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function downloadText(filename,text){
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function readWavFile(file){
  const buf=await file.arrayBuffer();
  const parsed=parseWav(new Uint8Array(buf));
  return parsed.samples;
}

// ---------------------------------------------------------------------------
// 1. Source bench: import the original page's exported WAVs, build first bells.
// ---------------------------------------------------------------------------
function bindSource(){
  $('import-brass').onchange=async e=>{try{
    state.brassWav=(await readWavFile(e.target.files[0]));
    say(`Brass WAV imported: ${state.brassWav.length/BLOCK} bells, starts ${noteStarts(state.brassWav).slice(0,8).join(',')}`);
    render();
  }catch(err){fail(err);}e.target.value='';};
  $('import-nickel').onchange=async e=>{try{
    state.nickelWav=await readWavFile(e.target.files[0]);
    say(`Nickel WAV imported: ${state.nickelWav.length/BLOCK} bells, starts ${noteStarts(state.nickelWav).slice(0,8).join(',')}`);
    render();
  }catch(err){fail(err);}e.target.value='';};
  $('build-first-mix').onclick=()=>act(()=>{
    if(!state.brassWav||!state.nickelWav)throw Error('Import both original-page WAVs first.');
    const bellL=state.brassWav.slice(0,BLOCK),bellR=state.nickelWav.slice(0,BLOCK);
    state.firstLeft=bellL;state.firstRight=bellR;
    state.firstMix=sumTracks(bellL,bellR);
    const restored=subtractTracks(state.firstMix,bellL);
    state.firstRestoreOk=equalSamples(restored,bellR);
    say(`First-bell mix built (${state.firstMix.length} samples). mix-minus-left restores right: ${state.firstRestoreOk}.`);
  });
  $('play-first-mix').onclick=()=>act(()=>{if(!state.firstMix)throw Error('Build the first-bell mix first.');play(encodeWav(state.firstMix));});
  $('download-first-mix').onclick=()=>act(()=>{if(!state.firstMix)throw Error('Build the first-bell mix first.');
    download('chime-first-bell-mix.wav',encodeWav(state.firstMix));});
}

let player=null;
function play(buffer){
  if(player)player.pause();
  const url=URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}));
  player=new Audio(url);player.addEventListener('ended',()=>URL.revokeObjectURL(url),{once:true});
  player.play().catch(e=>say(e.message));
}

// ---------------------------------------------------------------------------
// 2. Candidate bench + sending desk
// ---------------------------------------------------------------------------
function bindCandidates(){
  $('load-prescribed').onclick=()=>act(loadPrescribed);
  $('add-left-wav').onchange=async e=>addFromWav('left',e);
  $('add-right-wav').onchange=async e=>addFromWav('right',e);
  $('mix-desk').onclick=()=>act(()=>{
    const ln=$('select-left').value,rn=$('select-right').value;
    state.mix=createMix(state.left,state.right,ln,rn);
    state.pkg=receiverPackage({leftRegistry:state.left,rightRegistry:state.right,mix:state.mix});
    const rebuilt=rebuildFromPackage(state.pkg);
    state.session=beginSession(state.pkg,rebuilt.pairs);
    state.monitor=null;state.monitorArrivals=[];state.monitorResult=null;
    say(`Master mix rendered from ${ln}+${rn}; receiver rebuilt ${rebuilt.pairs.length} joint candidate pair(s).`);
  });
  $('play-master').onclick=()=>act(()=>{if(!state.mix)throw Error('Render the master mix first.');play(encodeWav(state.mix.mix));});
  $('download-master').onclick=()=>act(()=>{if(!state.mix)throw Error('Render the master mix first.');
    download('chime-master-mix.wav',encodeWav(state.mix.mix));});
  $('download-package').onclick=()=>act(()=>{if(!state.pkg)throw Error('Render the master mix first.');
    downloadText('chime-receiver-package.json',savePackage(state.pkg));});
  $('save-desk').onclick=()=>act(()=>{if(!state.mix)throw Error('Render the master mix first.');
    downloadText('chime-mix-desk.json',saveDesk({leftRegistry:state.left,rightRegistry:state.right,mix:state.mix}));});
  $('open-desk').onchange=async e=>{try{
    const room=openDesk(await e.target.files[0].text());
    state.left=room.leftRegistry;state.right=room.rightRegistry;state.mix=room.mix;
    state.pkg=receiverPackage(room);
    state.session=beginSession(state.pkg,rebuildFromPackage(state.pkg).pairs);
    say('Desk archive reopened; judgement rebuilt from the stored samples.');
    render();
  }catch(err){fail(err);}e.target.value='';};
}

function loadPrescribed(){
  const s=prescribedScenario();
  let left=emptyRegistry('left'),right=emptyRegistry('right');
  left=addCandidate(left,'left-ref',s.tapes.left);
  right=addCandidate(right,'right-ref',s.tapes.right);
  left=addReordered(left,'left-12','left-ref',s.perms.p12);
  left=addReordered(left,'left-56','left-ref',s.perms.p56);
  right=addReordered(right,'right-12','right-ref',s.perms.p12);
  right=addReordered(right,'right-56','right-ref',s.perms.p56);
  state.left=left;state.right=right;
  state.prescribed=s;
  say('Prescribed eight-bell Brass/Nickel candidates registered (3 per side, no double swap).');
}

async function addFromWav(side,e){
  try{
    const samples=await readWavFile(e.target.files[0]);
    const name=prompt(`Name this ${side} candidate version:`,e.target.files[0].name.replace(/\.wav$/i,''));
    if(!name)return;
    state[side]=addCandidate(state[side],name,samples);
    say(`${side} candidate ${name} added (${samples.length/BLOCK} bells, hash ${waveformHash(samples)}).`);
    render();
  }catch(err){fail(err);}e.target.value='';
}

// ---------------------------------------------------------------------------
// 3. Listening window desk
// ---------------------------------------------------------------------------
function bindWindows(){
  $('apply-caps').onclick=()=>act(()=>{
    state.caps={maxWindows:Number($('cap-windows').value),maxBells:Number($('cap-bells').value)};
    if(state.session){const r=rejudge(state.session,state.caps);state.front=r.front;}
    say(`Caps set to ${state.caps.maxWindows} window(s), ${state.caps.maxBells} newly exposed bell(s).`);
  });
  $('lock-plan').onclick=()=>act(()=>{
    const plan=currentPlan();if(!plan)throw Error('No feasible plan under the current caps to lock.');
    state.session=lockPlan(state.session,plan);state.lockedPlan=plan;
    say('Plan locked (drafts record no audio).');
  });
  $('open-window').onclick=()=>act(()=>{
    if(!state.mix)throw Error('Render the master mix first.');
    const positions=$('window-positions').value.split(',').map(x=>Number(x.trim())).filter(x=>Number.isInteger(x));
    const r=openWindow(state.session,positions,state.mix.tracks.left);
    state.session=r.session;state.lastAlive=r.alive;
    say(`Opened real window [${positions.join(',')}]; ${r.alive.length} joint pair(s) still compatible.`);
  });
  $('save-session').onclick=()=>act(()=>{if(!state.session)throw Error('No window session yet.');
    downloadText('chime-window-session.json',saveSession(state.pkg,state.session,state.caps));});
  $('open-package-file').onchange=async e=>{try{
    state.pkg=openPackage(await e.target.files[0].text());
    state.session=beginSession(state.pkg,rebuildFromPackage(state.pkg).pairs);
    state.mix=null;state.monitor=null;state.monitorArrivals=[];state.monitorResult=null;
    say('Receiver package opened; joint candidates rebuilt from its public WAVs.');
    render();
  }catch(err){fail(err);}e.target.value='';};
  $('open-session-file').onchange=async e=>{try{
    if(!state.pkg)throw Error('Open the matching receiver package before resuming a session.');
    const stored=openSession(state.pkg,await e.target.files[0].text());
    state.session=resumeSession(state.pkg,stored.arrivals);
    if(stored.caps)state.caps=stored.caps;
    say(`Session resumed with ${stored.arrivals.length} real arrival(s); judgement rebuilt from samples.`);
    render();
  }catch(err){fail(err);}e.target.value='';};
}

function currentPlan(){
  const front=feasiblePlans(state.session,state.caps);
  state.front=front;
  return adoptPlan(state.session,state.caps);
}

// ---------------------------------------------------------------------------
// 4. Independent monitor
// ---------------------------------------------------------------------------
function bindMonitor(){
  $('monitor-mount').onclick=()=>act(()=>{
    if(!state.pkg)throw Error('Open or render a receiver package first.');
    state.monitor=mountMonitor(state.pkg);state.monitorArrivals=[];
    state.monitorResult=null;state.monitorWitness=null;
    $('monitor-verdict').textContent='';
    say('Independent monitor mounted; compatible waveform set rebuilt from the package.');
  });
  $('monitor-arrival').onchange=async e=>{try{
    if(!state.monitor)throw Error('Mount the monitor first.');
    const samples=await readWavFile(e.target.files[0]);
    const start=Number($('arrival-start').value);
    const positions=Array.from({length:samples.length/BLOCK},(_,k)=>start+k);
    const staged={side:$('arrival-side').value,positions,samples};
    state.monitor=stageArrival(state.monitor,staged);state.monitorArrivals.push(staged);
    say(`Real ${staged.side} fragment staged at bells [${positions.join(',')}].`);
    render();
  }catch(err){fail(err);}e.target.value='';};
  $('monitor-witness').onchange=async e=>{try{
    if(!state.monitor)throw Error('Mount the monitor first.');
    const side=$('monitor-side').value;
    const witness=importWitness(new Uint8Array(await e.target.files[0].arrayBuffer()));
    const result=verifyWitness(state.monitor,side,witness.samples);
    state.monitorResult=result;state.monitorWitness=witness;state.monitorSide=side;
    say(`Monitor verdict: ${result.verdict.toUpperCase()}${result.locate?` · first mismatch bell ${result.locate.block} sample ${result.locate.inBlock} (${result.locate.expected} -> ${result.locate.actual})`:''}`);
    render();
  }catch(err){fail(err);}e.target.value='';};
  $('download-signed').onclick=()=>act(()=>{
    const ev=signedWave(state.monitor,state.monitorSide,state.monitorResult);
    download(`chime-signed-${state.monitorSide}-${ev.name}.wav`,encodeWav(ev.samples));
    say('Provable track downloaded as a real WAV.');
  });
  $('save-monitor-record').onclick=()=>act(()=>{if(!state.monitorResult)throw Error('Run a verification first.');
    downloadText('chime-monitor-record.json',JSON.stringify({verdict:state.monitorResult.verdict,
      side:state.monitorSide,locate:state.monitorResult.locate??null},null,2));});
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function renderRegistry(reg,selectId){
  const sel=$(selectId);if(!sel)return;
  sel.replaceChildren(...reg.items.map(c=>{
    const o=document.createElement('option');o.value=c.name;
    o.textContent=`${c.name} · ${c.hash}${c.rule?' · reordered':''}`;return o;
  }));
}

function render(){
  renderRegistry(state.left,'select-left');
  renderRegistry(state.right,'select-right');
  $('candidate-list').textContent=
    `left: ${state.left.items.map(c=>c.name).join(', ')||'—'}\nright: ${state.right.items.map(c=>c.name).join(', ')||'—'}`;
  // first-bell evidence
  if(state.firstMix){
    $('first-mix-info').textContent=
      `samples 0..79 = ${state.firstMix[0]}, 80..159 = ${state.firstMix[80]} · mix−left==right: ${state.firstRestoreOk}`;
  }
  // joint candidates + audible collapse
  if(state.pkg){
    const rebuilt=rebuildFromPackage(state.pkg);
    const audible=audiblePairs(rebuilt.pairs,rebuilt.left,rebuilt.right);
    $('joint-info').textContent=rebuilt.pairs.length
      ?`${rebuilt.pairs.length} named joint pair(s); ${audible.length} distinct audible waveform pair(s).\n`+
       rebuilt.pairs.map(p=>`${p.left} + ${p.right}`).join('\n')
      :'CONTRADICTION: no public left/right combination sums to this mix.';
    $('master-info').textContent=`${state.pkg.blocks} bells · mix hash ${state.pkg.mixHash} · bell starts ${noteStarts(state.pkg.mix).join(',')} · peak ${fullPeak(state.pkg.mix)}`;
  }
  // button availability follows the actual state
  $('play-first-mix').disabled=!state.firstMix;
  $('download-first-mix').disabled=!state.firstMix;
  $('mix-desk').disabled=!state.left.items.length||!state.right.items.length;
  $('play-master').disabled=!state.mix;
  $('download-master').disabled=!state.mix;
  $('download-package').disabled=!state.pkg;
  $('save-desk').disabled=!state.mix;
  $('monitor-mount').disabled=!state.pkg;
  $('save-session').disabled=!state.session;
  $('open-window').disabled=!state.session;
  $('save-monitor-record').disabled=!state.monitorResult;
  // windows
  if(state.session){
    const alive=survivingPairs(state.session);
    $('window-info').textContent=
      `opened bells: ${state.session.opened.length?state.session.opened.join(','):'none'} · ${alive.length} compatible pair(s):\n`+
      alive.map(p=>`${p.left} + ${p.right}`).join('\n');
    const front=feasiblePlans(state.session,state.caps);
    state.front=front;
    $('plan-info').textContent=front.length
      ?front.map((p,i)=>`${i===0?'[adopted] ':'         '}${p.windowCount} window(s), ${p.bellCount} bell(s) · windows ${p.windows.map(w=>'['+w.positions.join(',')+']').join(' ')}`).join('\n')
      :'No plan guarantees full distinction under these caps. '+JSON.stringify(noSolutionInfo(state.session,state.caps).observationGroups.map(g=>g.map(p=>`${p.left}+${p.right}`)));
    $('lock-plan').disabled=!front.length;
    $('open-window').disabled=false;
    $('cap-windows').value=state.caps.maxWindows;$('cap-bells').value=state.caps.maxBells;
  }
  // monitor
  if(state.monitor){
    const {alive}=rebuildTargets(state.monitor);
    $('monitor-info').textContent=`${alive.length} compatible pair(s) after ${state.monitorArrivals.length} real arrival(s).\n`+
      alive.map(p=>`${p.left} + ${p.right}`).join('\n');
    const r=state.monitorResult;
    if(r){
      $('monitor-verdict').textContent=r.verdict.toUpperCase()+
        (r.locate?` · mismatch at bell ${r.locate.block}, in-bell sample ${r.locate.inBlock}: expected ${r.locate.expected}, got ${r.locate.actual}`:'')+
        ` · matches ${r.matches.length}, mismatches ${r.mismatches.length}`;
      $('download-signed').disabled=r.verdict!=='sign';
    }
  }
}

function init(){
  bindSource();bindCandidates();bindWindows();bindMonitor();
  $('cap-windows').value=state.caps.maxWindows;$('cap-bells').value=state.caps.maxBells;
  render();
}
document.addEventListener('DOMContentLoaded',init);
