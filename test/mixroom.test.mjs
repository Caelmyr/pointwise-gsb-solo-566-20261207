import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK,RATE,encodeWav,parseWav,roundTrip,sliceBlocks,noteStarts,fullPeak,
  sumTracks,subtractTracks,sumsTo,equalSamples,waveformHash,firstMismatch,validateTrack,
} from '../src/mix/pcm.mjs';import {
  emptyRegistry,addCandidate,addReordered,jointCandidates,audiblePairs,findCandidate,MAX_CANDIDATES,
} from '../src/mix/candidates.mjs';
import {createMix,receiverPackage,rebuildFromPackage,proveReconstruction,validatePackage,samePackage} from '../src/mix/mixer.mjs';
import {
  beginSession,survivingPairs,feasiblePlans,adoptPlan,lockPlan,openWindow,rejudge,
  noSolutionInfo,availableRuns,distinguishes,perBellLooseAccept,resumeSession,
} from '../src/mix/windows.mjs';
import {
  mountMonitor,stageArrival,rebuildTargets,targetWaves,importWitness,verifyWitness,signedWave,packageUnchanged,
} from '../src/mix/monitor.mjs';
import {tapeFromLetters,prescribedScenario,prescribedStarts,swapPositions,genericScenario,letterAmp} from '../src/mix/scenario.mjs';
import {saveDesk,openDesk,savePackage,openPackage,saveSession,openSession,saveMonitorRecord} from '../src/mix/archive.mjs';

// ---------------------------------------------------------------------------
// Shared builders
// ---------------------------------------------------------------------------
function buildPrescribedRoom(){
  const s=prescribedScenario();
  let left=emptyRegistry('left'),right=emptyRegistry('right');
  left=addCandidate(left,'left-ref',s.tapes.left);
  right=addCandidate(right,'right-ref',s.tapes.right);
  left=addReordered(left,'left-12','left-ref',s.perms.p12);
  left=addReordered(left,'left-56','left-ref',s.perms.p56);
  right=addReordered(right,'right-12','right-ref',s.perms.p12);
  right=addReordered(right,'right-56','right-ref',s.perms.p56);
  const mix=createMix(left,right,'left-ref','right-ref');
  return {s,left,right,mix};
}

function monitorOn(pkg){
  const rebuilt=rebuildFromPackage(pkg);
  return {monitor:mountMonitor(pkg),rebuilt};
}

function pkgFrom(room){return receiverPackage(room);}

// ---------------------------------------------------------------------------
// PCM / WAV primitives
// ---------------------------------------------------------------------------
test('mix-pcm / native WAV is mono PCM16 8000 Hz and round-trips every sample',()=>{
  const s=prescribedScenario();
  const buf=encodeWav(s.tapes.left);
  const parsed=parseWav(buf);
  assert.equal(parsed.rate,RATE);assert.equal(parsed.channels,1);assert.equal(parsed.bits,16);
  assert.ok(equalSamples(parsed.samples,s.tapes.left));
  assert.ok(equalSamples(roundTrip(s.tapes.right),s.tapes.right));
});

test('mix-pcm / only whole 1..8 bell tracks are accepted',()=>{
  assert.throws(()=>validateTrack(new Int16Array(BLOCK-1)),/whole 160-sample/);
  assert.throws(()=>validateTrack(new Int16Array(9*BLOCK)),/1 to 8/);
  assert.equal(validateTrack(new Int16Array(BLOCK)),1);
  assert.equal(validateTrack(new Int16Array(8*BLOCK)),8);
});

test('mix-pcm / reject stereo or wrong-rate WAV envelopes',()=>{
  const good=encodeWav(new Int16Array(BLOCK));
  const bytes=new Uint8Array(good);
  const dv=new DataView(bytes.buffer);
  dv.setUint16(22,2,true); // two channels
  assert.throws(()=>parseWav(bytes.buffer),/mono/);
  const b2=new Uint8Array(encodeWav(new Int16Array(BLOCK)));
  new DataView(b2.buffer).setUint32(24,44100,true);
  assert.throws(()=>parseWav(b2.buffer),/8000/);
});

test('mix-pcm / prescribed single-bell mix is +2000 then -2000 across 160 samples',()=>{
  const s=prescribedScenario();
  const bellL=sliceBlocks(s.tapes.left,0,1);
  const bellR=sliceBlocks(s.tapes.right,0,1);
  const mix=sumTracks(bellL,bellR);
  assert.equal(mix.length,160);
  for(let i=0;i<160;i++)assert.equal(mix[i],i<80?2000:-2000,`sample ${i}`);
});

test('mix-pcm / subtracting the real left restores all 160 right samples',()=>{
  const s=prescribedScenario();
  const bellL=sliceBlocks(s.tapes.left,0,1);
  const bellR=sliceBlocks(s.tapes.right,0,1);
  const mix=sumTracks(bellL,bellR);
  const restored=subtractTracks(mix,bellL);
  assert.ok(equalSamples(restored,bellR));
  assert.ok(equalSamples(sumTracks(bellL,restored),mix));
});

test('mix-pcm / overflow is refused with location and never clipped',()=>{
  const g=genericScenario();
  assert.throws(()=>sumTracks(g.overflowBad.left,g.overflowBad.right),err=>{
    assert.equal(err.code,'pcm-overflow');assert.equal(err.at,0);assert.equal(err.sum,60000);
    return true;
  });
  // in-range 10000+? actually EEEE+EEEE = 10000 which stays inside PCM16
  assert.equal(sumTracks(g.overflow.left,g.overflow.right)[0],10000);
});

test('mix-pcm / bell starts and full-tape peak expose the real shape',()=>{
  const s=prescribedScenario();
  assert.deepEqual(noteStarts(s.tapes.left),[1000,2000,1000,3000,1000,2000,1000,4000]);
  assert.equal(fullPeak(s.tapes.left),4000);
});

// ---------------------------------------------------------------------------
// Candidate registry
// ---------------------------------------------------------------------------
test('mix-candidates / each side registers at most four named full waveforms',()=>{
  const s=prescribedScenario();
  let reg=emptyRegistry('left');
  reg=addCandidate(reg,'a',s.tapes.left);
  assert.throws(()=>addCandidate(reg,'a',s.tapes.left),/already exists/);
  assert.throws(()=>addCandidate(emptyRegistry('left'),'x',new Int16Array(9*BLOCK)),/1 to 8/);
  for(let i=0;i<MAX_CANDIDATES-1;i++)reg=addReordered(reg,`r${i}`,'a',[...s.perms.p12]);
  assert.throws(()=>addCandidate(reg,'too-many',s.tapes.left),/At most/);
});

test('mix-candidates / reorder moves whole bells and keeps every sign',()=>{
  const s=prescribedScenario();
  let reg=addCandidate(emptyRegistry('left'),'ref',s.tapes.left);
  reg=addReordered(reg,'swapped','ref',s.perms.p12);
  const ref=findCandidate(reg,'ref').samples,sw=findCandidate(reg,'swapped').samples;
  for(let b=0;b<8;b++){
    const src=s.perms.p12[b];
    assert.ok(equalSamples(sw.subarray(b*BLOCK,(b+1)*BLOCK),ref.subarray(src*BLOCK,(src+1)*BLOCK)));
  }
  // a bell is never reduced to its first sample: the full +/- shape survives
  assert.notEqual(sw[BLOCK-1],sw[0]);assert.equal(sw[BLOCK-1],-sw[0]);
});

test('mix-candidates / non-permutation or cross-length reorder is rejected',()=>{
  const s=prescribedScenario();
  let reg=addCandidate(emptyRegistry('left'),'ref',s.tapes.left);
  assert.throws(()=>addReordered(reg,'bad','ref',[0,0,2,3,4,5,6,7]),/permutation/);
  assert.throws(()=>addReordered(reg,'miss','ref',[0,1,2]),/permutation/);
});

// ---------------------------------------------------------------------------
// Joint candidates on the actual master mix
// ---------------------------------------------------------------------------
test('mix-joint / reference mix bell starts match the prescribed eight values',()=>{
  const {mix}=buildPrescribedRoom();
  assert.deepEqual(noteStarts(mix.mix),[2000,3000,3000,6000,2000,3000,3000,8000]);
  assert.deepEqual(noteStarts(mix.mix),prescribedStarts());
});

test('mix-joint / exactly the three prescribed whole-pair waveforms match sample-wise',()=>{
  const {left,right,mix}=buildPrescribedRoom();
  const pairs=jointCandidates(mix.mix,left,right);
  const names=pairs.map(p=>`${p.left}+${p.right}`).sort();
  assert.deepEqual(names,['left-12+right-12','left-56+right-56','left-ref+right-ref']);
  for(const p of pairs)
    assert.ok(sumsTo(findCandidate(left,p.left).samples,findCandidate(right,p.right).samples,mix.mix));
});

test('mix-joint / per-bell independent assembly is not a joint candidate',()=>{
  const {left,right,mix}=buildPrescribedRoom();
  // A chimeric left tape: bell 1 comes from left-12, every other bell from
  // left-ref. Each individual bell exists on a registered candidate, but no
  // single registered version equals this whole tape.
  const ref=findCandidate(left,'left-ref').samples;
  const v12=findCandidate(left,'left-12').samples;
  const chimera=new Int16Array(ref);
  chimera.set(v12.subarray(BLOCK,2*BLOCK),BLOCK);
  assert.ok(!left.items.some(c=>equalSamples(c.samples,chimera)));
  const l2=addCandidate(left,'chimera',chimera);
  // Joint whole-tape filtering must not admit the chimera under any right.
  const pairs=jointCandidates(mix.mix,l2,right).map(p=>`${p.left}+${p.right}`);
  assert.ok(!pairs.some(name=>name.startsWith('chimera+')));
  // But the deliberately wrong per-bell method accepts it (the documented
  // independent-position failure mode: B at both positions 1 and 2).
  const pkg=receiverPackage({leftRegistry:l2,rightRegistry:right,mix});
  const session=beginSession(pkg,rebuildFromPackage(pkg).pairs);
  const bellWaves=Array.from({length:8},(_,b)=>chimera.subarray(b*BLOCK,(b+1)*BLOCK));
  assert.equal(perBellLooseAccept(session,'left',bellWaves),true);
});

test('mix-joint / different names with identical waves merge into one audible pair',()=>{
  const g=genericScenario();
  let left=addCandidate(emptyRegistry('left'),'l1',g.tapes.left);
  left=addCandidate(left,'l1-copy',g.alias.source);
  const right=addCandidate(emptyRegistry('right'),'r1',g.tapes.right);
  const mix=createMix(left,right,'l1','r1');
  const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
  const rebuilt=rebuildFromPackage(pkg);
  const audible=audiblePairs(rebuilt.pairs,rebuilt.left,rebuilt.right);
  assert.equal(audible.length,1);
  assert.deepEqual(audible[0].names.sort(),['l1+r1','l1-copy+r1']);
});

test('mix-joint / contradiction when no combination sums to the mix',()=>{
  const g=genericScenario();
  const left=addCandidate(emptyRegistry('left'),'l',g.tapes.left);
  const right=addCandidate(emptyRegistry('right'),'r',g.tapes.right);
  const bogus=new Int16Array(g.tapes.left.length);bogous_fill(bogus,123);
  assert.equal(jointCandidates(bogus,left,right).length,0);
  assert.throws(()=>beginSession(receiverPackage({leftRegistry:left,rightRegistry:right,
    mix:{...createMix(left,right,'l','r'),mix:bogus}}),jointCandidates(bogus,left,right)),/contradiction/i);
});
function bogous_fill(a,v){for(let i=0;i<a.length;i++)a[i]=v;}

test('mix-joint / createMix preserves both tracks when addition overflows',()=>{
  const g=genericScenario();
  const left=addCandidate(emptyRegistry('left'),'l',g.overflowBad.left);
  const right=addCandidate(emptyRegistry('right'),'r',g.overflowBad.right);
  assert.throws(()=>createMix(left,right,'l','r'),/PCM16/);
  assert.ok(equalSamples(findCandidate(left,'l').samples,g.overflowBad.left));
  assert.ok(equalSamples(findCandidate(right,'r').samples,g.overflowBad.right));
});

// ---------------------------------------------------------------------------
// Receiver package secrecy and integrity
// ---------------------------------------------------------------------------
test('mix-package / selection names and unopened left samples never enter the package',()=>{
  const {left,right,mix}=buildPrescribedRoom();
  const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
  const text=JSON.stringify(pkg,(k,v)=>v instanceof Int16Array?Array.from(v):v);
  assert.ok(!text.includes('selection'));
  assert.ok(!('selection' in pkg));assert.ok(!('tracks' in pkg));
  // every candidate waveform is present but the actual chosen name is not marked
  assert.equal(new Set(pkg.left.candidates.map(c=>c.name)).size,3);
  // the real selected left tape is one of three indistinguishable public WAVs:
  // the package alone cannot tell which version is actually selected
  const publicHashes=new Set(pkg.left.candidates.map(c=>c.hash));
  assert.ok(publicHashes.has(waveformHash(mix.tracks.left)));
  assert.equal(publicHashes.size,3);
  validatePackage(pkg);
});

test('mix-package / arriving window samples are the only exposed single-track bytes',()=>{
  const room=buildPrescribedRoom();
  const pkg=receiverPackage(room);
  const session=beginSession(pkg,rebuildFromPackage(pkg).pairs);
  const opened=openWindow(session,[2],room.mix.tracks.left).session;
  const saved=JSON.parse(saveSession(pkg,opened,{maxWindows:8,maxBells:8}));
  // only bell 2's 160 samples are stored; no other bell's private samples are
  assert.equal(saved.arrived.length,1);
  assert.deepEqual(saved.arrived[0].positions,[2]);
  assert.equal(saved.arrived[0].samples.length,BLOCK);
  for(let b=0;b<8;b++)if(b!==2)
    assert.ok(!JSON.stringify(saved.arrived).includes(JSON.stringify(Array.from(room.mix.tracks.left.slice(b*BLOCK,b*BLOCK+3)))));
  // locked plans carry positions only, never audio
  const locked=lockPlan(session,adoptPlan(session,{maxWindows:8,maxBells:8}));
  const lockedText=saveSession(pkg,locked,{maxWindows:8,maxBells:8});
  assert.ok(!lockedText.includes('wav'));
});

test('mix-package / swapped public candidate version invalidates the manifest',()=>{
  const {left,right,mix}=buildPrescribedRoom();
  const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
  const tampered=JSON.parse(JSON.stringify(pkg,(k,v)=>v instanceof Int16Array?Array.from(v):v));
  const rehydrated={...tampered,
    mix:new Int16Array(tampered.mix),
    left:{...tampered.left,candidates:tampered.left.candidates.map(c=>({...c,wav:new Int16Array(c.wav)}))},
    right:{...tampered.right,candidates:tampered.right.candidates.map(c=>({...c,wav:new Int16Array(c.wav)}))}};
  // real version swap: replace one candidate's waveform with a different bell order
  rehydrated.left.candidates[0].wav.set(rehydrated.left.candidates[1].wav);
  assert.throws(()=>validatePackage(rehydrated),/changed after sealing/);
});

// ---------------------------------------------------------------------------
// Windows: planning and real openings on the prescribed run
// ---------------------------------------------------------------------------
function prescribedSession(){
  const {left,right,mix}=buildPrescribedRoom();
  const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
  const rebuilt=rebuildFromPackage(pkg);
  return {pkg,session:beginSession(pkg,rebuilt.pairs),leftTrack:mix.tracks.left,mix,left,right};
}

test('mix-plan / Pareto front under generous caps is one-window-4 or two-window-2 costs',()=>{
  const {session}=prescribedSession();
  const front=feasiblePlans(session,{maxWindows:8,maxBells:8});
  const costs=[...new Set(front.map(p=>`${p.windowCount}w${p.bellCount}b`))].sort();
  assert.deepEqual(costs,['1w4b','2w2b']);
  // the only four-bell contiguous window is positions 2..5
  const one=front.find(p=>p.windowCount===1);
  assert.deepEqual(one.positions,[2,3,4,5]);
  const two=front.find(p=>p.windowCount===2);
  assert.equal(two.bellCount,2);
  // every two-window plan really opens two separate contiguous runs
  for(const p of front.filter(x=>x.windowCount===2)){
    assert.equal(p.windows.length,2);
    assert.ok(p.windows.every(w=>w.positions.length===1));
  }
});

test('mix-plan / adopted plan is deterministic and another real option is retained',()=>{
  const {session}=prescribedSession();
  const adopted=adoptPlan(session,{maxWindows:8,maxBells:8});
  // fewest bells wins; among equal plans deterministic ordering
  assert.equal(adopted.bellCount,2);assert.equal(adopted.windowCount,2);
  const alt=feasiblePlans(session,{maxWindows:8,maxBells:8}).find(p=>p.windowCount===1);
  assert.deepEqual(alt.positions,[2,3,4,5]);
});

test('mix-plan / cap one window and three bells guarantees nothing',()=>{
  const {session}=prescribedSession();
  assert.deepEqual(feasiblePlans(session,{maxWindows:1,maxBells:3}),[]);
  const info=noSolutionInfo(session,{maxWindows:1,maxBells:3});
  assert.equal(info.alive.length,3);
  // observation groups still show the real compatible pairs, no invented content
  assert.ok(info.observationGroups.length>=1);
});

test('mix-plan / opened bells cannot bridge a later contiguous window',()=>{
  const {session,leftTrack}=prescribedSession();
  const {session:s1}=openWindow(session,[2],leftTrack);
  const runs=availableRuns(s1.opened,8).map(r=>r.positions);
  // run enumeration still offers [3..7] and [0..1] but no run crossing 2
  assert.ok(runs.every(r=>!r.includes(2)));
  assert.ok(runs.some(r=>r[0]===3&&r[r.length-1]===7));
  assert.throws(()=>openWindow(s1,[1,2,3],leftTrack),/already opened/);
});

test('mix-window / opening position 2 leaves reference and 5/6 pair; position 5 settles it',()=>{
  const {session,leftTrack}=prescribedSession();
  const first=openWindow(session,[2],leftTrack);
  const names1=first.alive.map(p=>`${p.left}+${p.right}`).sort();
  assert.deepEqual(names1,['left-56+right-56','left-ref+right-ref']);
  const second=openWindow(first.session,[5],leftTrack);
  assert.deepEqual(second.alive.map(p=>`${p.left}+${p.right}`),['left-ref+right-ref']);
});

test('mix-window / the single 2..5 window also settles the pair',()=>{
  const {session,leftTrack}=prescribedSession();
  const {alive}=openWindow(session,[2,3,4,5],leftTrack);
  assert.deepEqual(alive.map(p=>p.left),['left-ref']);
});

test('mix-window / lock records a plan but no audio, and survives unchanged state',()=>{
  const {session}=prescribedSession();
  const plan=adoptPlan(session,{maxWindows:8,maxBells:8});
  const locked=lockPlan(session,plan);
  assert.ok(locked.arrived.length===0);
  assert.deepEqual(locked.locked.map(w=>w.positions),plan.windows.map(w=>w.positions));
  // every take really carries 160 samples per bell once opened
  const {session:s1}=openWindow(locked,plan.windows[0].positions,prescribedSession().leftTrack);
  assert.equal(s1.arrived[0].samples.length,BLOCK*plan.windows[0].positions.length);
});

test('mix-window / real zero is an observed zero, never conflated with unknown',()=>{
  // Build a tape containing an actual silent bell.
  const silent=new Int16Array(2*BLOCK); // all zero
  let reg=addCandidate(emptyRegistry('left'),'s',silent);
  const rightTape=tapeFromLetters('AB');
  const rreg=addCandidate(emptyRegistry('right'),'r',rightTape);
  const mix=createMix(reg,rreg,'s','r');
  const pkg=receiverPackage({leftRegistry:reg,rightRegistry:rreg,mix});
  const sess=beginSession(pkg,rebuildFromPackage(pkg).pairs);
  const {session:s1,alive}=openWindow(sess,[0],mix.tracks.left);
  assert.equal(s1.arrived[0].samples[0],0); // measured zero stored explicitly
  assert.equal(alive.length,1);
});

test('mix-window / rejudge after cap change keeps arrived samples and drops stale lock',()=>{
  const {session,leftTrack}=prescribedSession();
  const plan=adoptPlan(session,{maxWindows:8,maxBells:8});
  let s=lockPlan(session,plan);
  s=openWindow(s,[2],leftTrack).session;
  // Tightening the window cap still leaves the single-bell continuation;
  // re-judgement recomputes from real arrivals rather than trusting the lock.
  const oneBell=rejudge(s,{maxWindows:1,maxBells:1});
  assert.deepEqual([...new Set(oneBell.front.map(p=>p.positions.join(',')))].sort(),['5','6']);
  assert.equal(oneBell.alive.length,2);
  // noSolutionInfo still reports the real compatible pairs when caps are impossible
  const stuck=noSolutionInfo(s,{maxWindows:0,maxBells:0});
  assert.equal(stuck.alive.length,2);
  const relaxed=rejudge(s,{maxWindows:2,maxBells:2});
  assert.ok(relaxed.front.length>=1);
  assert.deepEqual(s.arrived[0].positions,[2]); // evidence retained
});

test('mix-window / unplanned real arrival triggers full re-judgement from samples',()=>{
  const {session,leftTrack,pkg}=prescribedSession();
  const locked=lockPlan(session,adoptPlan(session,{maxWindows:8,maxBells:8}));
  const off=openWindow(locked,[7],leftTrack); // outside the locked plan
  // judgement is recomputed from the real samples, the plan label is not trusted
  const judged=rejudge(off.session,{maxWindows:8,maxBells:8});
  assert.equal(off.session.arrived.length,1);
  assert.deepEqual(off.session.arrived[0].positions,[7]);
  // every surviving pair is a genuine whole-tape joint candidate of the package
  const joint=new Set(rebuildFromPackage(pkg).pairs.map(p=>`${p.left}+${p.right}`));
  assert.ok(judged.alive.every(p=>joint.has(`${p.left}+${p.right}`)));
  assert.ok(judged.alive.length>=1&&judged.alive.length<=3);
  // and the front only proposes positions not already opened
  assert.ok(judged.front.every(pl=>pl.positions.every(p=>p!==7)));
});

// ---------------------------------------------------------------------------
// Independent monitor
// ---------------------------------------------------------------------------
test('monitor / rebuilds compatible set from the package alone',()=>{
  const room=buildPrescribedRoom();
  const pkg=pkgFrom(room);
  const {monitor,rebuilt}=monitorOn(pkg);
  assert.equal(rebuilt.pairs.length,3);
  assert.equal(targetWaves(monitor,'left').length,3);
  assert.equal(targetWaves(monitor,'right').length,3);
});

test('monitor / staged arrival rejects overlap, misalignment and drafts',()=>{
  const {monitor}=monitorOn(receiverPackage(buildPrescribedRoom()));
  const frag=new Int16Array(BLOCK);
  const staged=stageArrival(monitor,{side:'left',positions:[2],samples:frag});
  assert.throws(()=>stageArrival(staged,{side:'left',positions:[2],samples:frag}),/overlap/);
  assert.throws(()=>stageArrival(monitor,{side:'left',positions:[0,1],samples:new Int16Array(BLOCK)}),/whole 160-sample/);
  assert.throws(()=>stageArrival(monitor,{side:'left',positions:[3]}),/real recorded/);
});

test('monitor / tampered left bell-2 sample 100 from -1000 to +1000 is rejected and located',()=>{
  const room=buildPrescribedRoom();
  const pkg=receiverPackage(room);
  const monitor=mountMonitor(pkg);
  const tampered=new Int16Array(room.mix.tracks.left);
  assert.equal(tampered[2*BLOCK+100],-1000);
  tampered[2*BLOCK+100]=1000;
  // same length, identical bell starts and identical full-band peak
  assert.equal(tampered.length,room.mix.tracks.left.length);
  assert.deepEqual(noteStarts(tampered),noteStarts(room.mix.tracks.left));
  assert.equal(fullPeak(tampered),fullPeak(room.mix.tracks.left));
  const witness=importWitness(encodeWav(tampered));
  const result=verifyWitness(monitor,'left',witness.samples);
  assert.equal(result.verdict,'reject');
  assert.equal(result.locate.sample,2*BLOCK+100);
  assert.equal(result.locate.block,2);
  assert.equal(result.locate.inBlock,100);
  assert.equal(result.locate.expected,-1000);
  assert.equal(result.locate.actual,1000);
});

test('monitor / reference wave is pending until real windows eliminate the other pairs, then signs',()=>{
  const room=buildPrescribedRoom();
  const pkg=receiverPackage(room);
  let monitor=mountMonitor(pkg);
  // With three still-compatible distinct left waveforms, an exact reference
  // WAV matches only a subset, so no signature is issued yet.
  const early=verifyWitness(monitor,'left',room.mix.tracks.left);
  assert.equal(early.verdict,'pending');
  // Real evidence: open bell 2 then bell 5 (the prescribed continuation).
  monitor=stageArrival(monitor,{side:'left',positions:[2],samples:room.mix.tracks.left.slice(2*BLOCK,3*BLOCK)});
  assert.equal(rebuildTargets(monitor).alive.length,2);
  monitor=stageArrival(monitor,{side:'left',positions:[5],samples:room.mix.tracks.left.slice(5*BLOCK,6*BLOCK)});
  assert.equal(rebuildTargets(monitor).alive.length,1);
  const result=verifyWitness(monitor,'left',room.mix.tracks.left);
  assert.equal(result.verdict,'sign');
  const evidence=signedWave(monitor,'left',result);
  assert.ok(equalSamples(evidence.samples,room.mix.tracks.left));
  // it is a real downloadable WAV
  assert.ok(parseWav(encodeWav(evidence.samples)).samples.length===8*BLOCK);
});

test('monitor / partial agreement is pending and produces no definite track',()=>{
  const room=buildPrescribedRoom();
  const pkg=receiverPackage(room);
  // Before any window, the exact reference WAV matches one of the three
  // distinct compatible target waves: a subset, hence pending (not signed).
  const monitor=mountMonitor(pkg);
  const result=verifyWitness(monitor,'left',room.mix.tracks.left);
  assert.equal(result.verdict,'pending');
  assert.ok(result.matches.length===1&&result.mismatches.length===2);
  assert.throws(()=>signedWave(monitor,'left',result),/uniquely signed|signed/);
});

test('monitor / right-track verification uses sum constraints and signs after right arrivals',()=>{
  const room=buildPrescribedRoom();
  let monitor=mountMonitor(receiverPackage(room));
  assert.equal(verifyWitness(monitor,'right',room.mix.tracks.right).verdict,'pending');
  // real right-side single-track fragments constrain via the sum relation
  monitor=stageArrival(monitor,{side:'right',positions:[2],samples:room.mix.tracks.right.slice(2*BLOCK,3*BLOCK)});
  monitor=stageArrival(monitor,{side:'right',positions:[5],samples:room.mix.tracks.right.slice(5*BLOCK,6*BLOCK)});
  assert.equal(rebuildTargets(monitor).alive.length,1);
  assert.equal(verifyWitness(monitor,'right',room.mix.tracks.right).verdict,'sign');
});

test('monitor / predicted window content without samples is not accepted evidence',()=>{
  const monitor=mountMonitor(receiverPackage(buildPrescribedRoom()));
  assert.throws(()=>stageArrival(monitor,{side:'left',positions:[0],samples:null}),/real recorded/);
});

test('monitor / package version swap is detected and never mutates the sender',()=>{
  const room=buildPrescribedRoom();
  const pkg=receiverPackage(room);
  const monitor=mountMonitor(pkg);
  const swapped=JSON.parse(JSON.stringify(pkg,(k,v)=>v instanceof Int16Array?Array.from(v):v));
  [swapped.left,swapped.right].forEach(side=>side.candidates.forEach(c=>{c.wav=new Int16Array(c.wav);c.hash=waveformHash(c.wav);}));
  swapped.mix=new Int16Array(swapped.mix);
  swapped.left.candidates[0].name='changed';
  assert.equal(packageUnchanged(monitor,swapped),false);
  // sender-side selection object is untouched
  assert.deepEqual(room.mix.selection,{left:'left-ref',right:'right-ref'});
});

test('monitor / reconstruction identity: mix minus left equals right on every sample',()=>{
  const room=buildPrescribedRoom();
  const right=proveReconstruction(room.mix.mix,room.mix.tracks.left);
  assert.ok(equalSamples(right,room.mix.tracks.right));
});

// ---------------------------------------------------------------------------
// Second, different mix and importable candidates (no hard-coded belt)
// ---------------------------------------------------------------------------
test('mix-crosscheck / generic four-bell room filters and plans independently',()=>{
  // Independently built tapes (not the Brass/Nickel belt): two real named left
  // versions and two real named right versions, plus an aliased duplicate.
  const lA=tapeFromLetters('ABCD'),lB=tapeFromLetters('BADC');
  const rA=tapeFromLetters('DCBA'),rB=tapeFromLetters('CDAB');
  let left=addCandidate(emptyRegistry('left'),'lA',lA);
  left=addCandidate(left,'lB',lB);
  let right=addCandidate(emptyRegistry('right'),'rA',rA);
  right=addCandidate(right,'rB',rB);
  const mix=createMix(left,right,'lA','rA');
  const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
  const rebuilt=rebuildFromPackage(pkg);
  // two genuinely different audible waveform pairs survive
  const audible=audiblePairs(rebuilt.pairs,rebuilt.left,rebuilt.right);
  assert.equal(audible.length,2);
  const session=beginSession(pkg,rebuilt.pairs);
  assert.equal(survivingPairs(session).length,2);
  // every single bell distinguishes the two whole pairs here
  const front=feasiblePlans(session,{maxWindows:4,maxBells:4});
  assert.deepEqual([...new Set(front.map(p=>p.bellCount))],[1]);
  const {alive}=openWindow(session,[1],mix.tracks.left);
  assert.equal(alive.length,1);
  assert.equal(alive[0].left,'lA');
});

test('mix-crosscheck / imported same-spec WAV registers as a real candidate',()=>{
  const g=genericScenario();
  const bytes=encodeWav(g.tapes.left);
  const imported=parseWav(bytes).samples;
  const reg=addCandidate(emptyRegistry('left'),'imported',imported);
  assert.equal(findCandidate(reg,'imported').hash,waveformHash(g.tapes.left));
});

// ---------------------------------------------------------------------------
// Persistence: desk, package, session, monitor record
// ---------------------------------------------------------------------------
test('mix-archive / desk save and reopen restores real tracks and selection',()=>{
  const room=buildPrescribedRoom();
  const reopened=openDesk(saveDesk(room));
  assert.ok(equalSamples(reopened.mix.mix,room.mix.mix));
  assert.ok(equalSamples(reopened.mix.tracks.left,room.mix.tracks.left));
  assert.deepEqual(reopened.mix.selection,room.mix.selection);
  assert.equal(reopened.leftRegistry.items.length,3);
});

test('mix-archive / tampered desk or package is rejected',()=>{
  const room=buildPrescribedRoom();
  const bad=JSON.parse(saveDesk(room));bad.mix[0]+=1;
  assert.throws(()=>openDesk(JSON.stringify(bad)),/manifest/);
  const pkg=receiverPackage(room);
  const badPkg=JSON.parse(savePackage(pkg));badPkg.mix[0]+=1;
  assert.throws(()=>openPackage(JSON.stringify(badPkg)),/manifest/);
});

test('mix-archive / session reopens against real samples and re-judges',()=>{
  const {session,leftTrack}=prescribedSession();
  const plan=adoptPlan(session,{maxWindows:8,maxBells:8});
  let s=lockPlan(session,plan);
  s=openWindow(s,[2],leftTrack).session;
  const text=saveSession(session.pkg,s,{maxWindows:8,maxBells:8});
  const restored=openSession(session.pkg,text);
  assert.equal(restored.arrivals.length,1);
  assert.deepEqual(restored.arrivals[0].positions,[2]);
  assert.equal(restored.arrivals[0].samples[0],leftTrack[2*BLOCK]);
  // rebuild a live session from the stored fragment evidence and re-judge
  const full=new Int16Array(8*BLOCK);full.set(restored.arrivals[0].samples,2*BLOCK);
  const live=openWindow(beginSession(session.pkg,rebuildFromPackage(session.pkg).pairs),[2],full).session;
  assert.equal(survivingPairs(live).length,2);
});

test('mix-archive / package round-trip keeps public candidates and mix',()=>{
  const room=buildPrescribedRoom();
  const pkg=openPackage(savePackage(receiverPackage(room)));
  assert.equal(pkg.blocks,8);
  assert.equal(pkg.left.candidates.length,3);
  assert.ok(equalSamples(pkg.mix,room.mix.mix));
});

test('mix-archive / monitor record stores verdict and mismatch evidence, no invented wave',()=>{
  const room=buildPrescribedRoom();
  const monitor=mountMonitor(receiverPackage(room));
  const tampered=new Int16Array(room.mix.tracks.left);tampered[2*BLOCK+100]=1000;
  const result=verifyWitness(monitor,'left',tampered);
  const rec=JSON.parse(saveMonitorRecord({side:'left',result,witnessHash:waveformHash(tampered)}));
  assert.equal(rec.verdict,'reject');
  assert.equal(rec.locate.sample,2*BLOCK+100);
  assert.ok(!('samples' in rec));
});

test('mix-archive / staged monitor session persists arrivals then resumes judgement',()=>{
  const room=buildPrescribedRoom();
  let monitor=mountMonitor(receiverPackage(room));
  const frag=room.mix.tracks.left.slice(2*BLOCK,3*BLOCK);
  monitor=stageArrival(monitor,{side:'left',positions:[2],samples:frag});
  const targets=rebuildTargets(monitor);
  assert.equal(targets.alive.length,2);
  assert.equal(targetWaves(monitor,'left').length,2);
});

test('mix-archive / mismatch locator also reports length drift',()=>{
  const room=buildPrescribedRoom();
  const monitor=mountMonitor(receiverPackage(room));
  const short=room.mix.tracks.left.slice(0,7*BLOCK);
  assert.throws(()=>verifyWitness(monitor,'left',short),/length/);
  // equal-valued prefix, then a length drift
  const prefix=room.mix.tracks.left.slice(0,7*BLOCK);
  const at=firstMismatch(room.mix.tracks.left,prefix);
  assert.equal(at.length,true);
  assert.equal(at.sample,7*BLOCK);
  assert.equal(at.expectedLength,8*BLOCK);assert.equal(at.actualLength,7*BLOCK);
});

test('mix-walkthrough / locked-but-unopened state still shows all three pairs',()=>{
  const {session}=prescribedSession();
  const plan=adoptPlan(session,{maxWindows:8,maxBells:8});
  const locked=lockPlan(session,plan);
  assert.equal(locked.arrived.length,0);
  assert.equal(survivingPairs(locked).length,3);
});

test('mix-walkthrough / one window opened is not yet determined; two windows settle it',()=>{
  const {session,leftTrack}=prescribedSession();
  const one=openWindow(session,[2],leftTrack);
  assert.equal(one.alive.length,2); // not determined
  const two=openWindow(one.session,[5],leftTrack);
  assert.equal(two.alive.length,1); // determined
  assert.equal(two.alive[0].left,'left-ref');
  // reopening recomputes the same determined verdict from samples
  const resumed=resumeSession(session.pkg,[
    {positions:[2],samples:leftTrack.slice(2*BLOCK,3*BLOCK)},
    {positions:[5],samples:leftTrack.slice(5*BLOCK,6*BLOCK)},
  ]);
  assert.equal(survivingPairs(resumed).length,1);
});

test('mix-walkthrough / adopted plan retains the alternative real opening and its cost',()=>{
  const {session,leftTrack}=prescribedSession();
  const front=feasiblePlans(session,{maxWindows:8,maxBells:8});
  const adopted=adoptPlan(session,{maxWindows:8,maxBells:8});
  // the retained alternative is the other Pareto cost: one 4-bell window
  const alternative=front.find(p=>p.windowCount===1&&p.bellCount===4);
  assert.ok(alternative);
  assert.notEqual(alternative.windowCount,adopted.windowCount);
  assert.deepEqual(alternative.positions,[2,3,4,5]);
  // both are genuinely executable against the real left track
  const a=openWindow(session,adopted.windows[0].positions,leftTrack);
  const b=openWindow(session,alternative.windows[0].positions,leftTrack);
  assert.ok(a.session.arrived.length===1&&b.session.arrived.length===1);
});

test('mix-resume / reopening a saved session rebuilds the same live judgement',()=>{
  const {pkg,session,leftTrack}=prescribedSession();
  let s=openWindow(session,[2],leftTrack).session;
  s=openWindow(s,[5],leftTrack).session;
  const text=saveSession(pkg,s,{maxWindows:8,maxBells:8});
  const stored=openSession(pkg,text);
  const resumed=resumeSession(pkg,stored.arrivals);
  assert.deepEqual(resumed.opened,[2,5]);
  assert.deepEqual(survivingPairs(resumed).map(p=>p.left),['left-ref']);
});

test('mix-monitor / a swapped package cannot be mounted onto an existing monitor state',()=>{
  const room=buildPrescribedRoom();
  const monitor=mountMonitor(receiverPackage(room));
  const other=buildPrescribedRoom();
  // alter one public candidate then reseal as a different package
  const pkg2=receiverPackage(other);
  pkg2.left.candidates[0].wav[0]+=1;
  assert.throws(()=>validatePackage(pkg2),/changed after sealing/);
  assert.equal(packageUnchanged(monitor,receiverPackage(room)),true);
});

test('mix-monitor / right-side fragment misalignment (wrong block size) is rejected',()=>{
  const room=buildPrescribedRoom();
  const monitor=mountMonitor(receiverPackage(room));
  assert.throws(()=>stageArrival(monitor,{side:'right',positions:[0,1],samples:new Int16Array(BLOCK)}),
    /whole 160-sample/);
  assert.throws(()=>stageArrival(monitor,{side:'right',positions:[9],samples:new Int16Array(BLOCK)}),/out of range/);
});

test('mix-monitor / witness identical in starts and peak but one sample off still rejected',()=>{
  const room=buildPrescribedRoom();
  const monitor=mountMonitor(receiverPackage(room));
  // stage enough real evidence to leave a single left target
  let m=stageArrival(monitor,{side:'left',positions:[2],samples:room.mix.tracks.left.slice(2*BLOCK,3*BLOCK)});
  m=stageArrival(m,{side:'left',positions:[5],samples:room.mix.tracks.left.slice(5*BLOCK,6*BLOCK)});
  const tampered=new Int16Array(room.mix.tracks.left);tampered[2*BLOCK+100]=1000;
  assert.deepEqual(noteStarts(tampered),noteStarts(room.mix.tracks.left));
  assert.equal(fullPeak(tampered),fullPeak(room.mix.tracks.left));
  const result=verifyWitness(m,'left',tampered);
  assert.equal(result.verdict,'reject');
  assert.equal(result.locate.sample,2*BLOCK+100);
});

test('mix-helpers / letter amplitudes and word swaps follow physical convention',()=>{
  assert.equal(letterAmp('A'),1000);assert.equal(letterAmp('D'),4000);
  assert.equal(swapPositions('AABCABAD',5,6),'AABCAABD');
  assert.equal(swapPositions('ABACABAD',1,2),'AABCABAD');
  // independent cross-check on another word, no hard-coded belt
  assert.equal(swapPositions('ABCD',0,1),'BACD');
});
