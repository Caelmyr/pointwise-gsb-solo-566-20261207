// End-to-end smoke test of the exact browser workflow, headless in node.
import {BLOCK,encodeWav,parseWav,noteStarts,equalSamples} from './src/mix/pcm.mjs';
import {emptyRegistry,addCandidate,addReordered,audiblePairs} from './src/mix/candidates.mjs';
import {createMix,receiverPackage,rebuildFromPackage} from './src/mix/mixer.mjs';
import {beginSession,feasiblePlans,lockPlan,openWindow,survivingPairs,resumeSession} from './src/mix/windows.mjs';
import {mountMonitor,stageArrival,rebuildTargets,verifyWitness,signedWave} from './src/mix/monitor.mjs';
import {prescribedScenario,prescribedStarts,tapeFromLetters} from './src/mix/scenario.mjs';
import {saveDesk,openDesk,savePackage,openPackage,saveSession,openSession,saveMonitorRecord} from './src/mix/archive.mjs';
import {writeFileSync,readFileSync,mkdirSync,rmSync} from 'node:fs';

const out='.smoke';rmSync(out,{recursive:true,force:true});mkdirSync(out);
const log=[];const check=(name,cond)=>{if(!cond)throw Error('FAIL '+name);log.push('ok - '+name);};

// The original page's note WAVs (same wav() convention, 30 notes each).
const brass=tapeFromLetters('ABACABADABACABADABACABAEABCBCD');
const nickel=tapeFromLetters('AABCABADABACABADABACABAEABCBCD');
writeFileSync(out+'/brass.wav',Buffer.from(encodeWav(brass)));
writeFileSync(out+'/nickel.wav',Buffer.from(encodeWav(nickel)));

// Re-import exactly like the browser file picker.
const bImp=parseWav(new Uint8Array(readFileSync(out+'/brass.wav'))).samples;
const nImp=parseWav(new Uint8Array(readFileSync(out+'/nickel.wav'))).samples;
check('imported original WAVs round-trip',equalSamples(bImp,brass)&&equalSamples(nImp,nickel));

// First-bell mix: +2000 then -2000; subtraction restores the real right.
const bellL=bImp.slice(0,BLOCK),bellR=nImp.slice(0,BLOCK);
const firstMix=bellL.map((v,i)=>v+bellR[i]);
check('bell0 first half +2000',firstMix.slice(0,80).every(v=>v===2000));
check('bell0 second half -2000',firstMix.slice(80,160).every(v=>v===-2000));
writeFileSync(out+'/first-bell-mix.wav',Buffer.from(encodeWav(new Int16Array(firstMix))));

// Prescribed room.
const s=prescribedScenario();
let left=addCandidate(emptyRegistry('left'),'left-ref',s.tapes.left);
let right=addCandidate(emptyRegistry('right'),'right-ref',s.tapes.right);
left=addReordered(left,'left-12','left-ref',s.perms.p12);
left=addReordered(left,'left-56','left-ref',s.perms.p56);
right=addReordered(right,'right-12','right-ref',s.perms.p12);
right=addReordered(right,'right-56','right-ref',s.perms.p56);
check('three candidates per side',left.items.length===3&&right.items.length===3);

const mix=createMix(left,right,'left-ref','right-ref');
check('bell starts equal prescribed',JSON.stringify(noteStarts(mix.mix))===JSON.stringify(prescribedStarts()));
check('prescribed starts literal',JSON.stringify(prescribedStarts())===JSON.stringify([2000,3000,3000,6000,2000,3000,3000,8000]));

// Receiver package: no selection names / no private tracks leak.
const pkg=receiverPackage({leftRegistry:left,rightRegistry:right,mix});
check('package hides selection',!('selection'in pkg)&&!('tracks'in pkg));
const rebuilt=rebuildFromPackage(pkg);
check('three joint pairs',rebuilt.pairs.length===3);
check('three distinct audible pairs',audiblePairs(rebuilt.pairs,rebuilt.left,rebuilt.right).length===3);
const names=rebuilt.pairs.map(p=>`${p.left}+${p.right}`).sort();
check('exact three pair names',JSON.stringify(names)===JSON.stringify(['left-12+right-12','left-56+right-56','left-ref+right-ref']));

// Planning: non-dominated costs 1w4b and 2w2b; only 4-bell window is 2..5.
let session=beginSession(pkg,rebuilt.pairs);
const front=feasiblePlans(session,{maxWindows:8,maxBells:8});
const costs=[...new Set(front.map(p=>`${p.windowCount}w${p.bellCount}b`))].sort();
check('pareto costs',JSON.stringify(costs)===JSON.stringify(['1w4b','2w2b']));
check('only 4-bell window is 2..5',JSON.stringify(front.find(p=>p.windowCount===1).positions)===JSON.stringify([2,3,4,5]));
check('1 window / 3 bells has no solution',feasiblePlans(session,{maxWindows:1,maxBells:3}).length===0);

// Lock then walk the prescribed two separate windows: bell 2, then bell 5.
const adopted=front.find(p=>p.windowCount===2);
let locked=lockPlan(session,adopted);
check('lock holds no audio',locked.arrived.length===0&&locked.locked.length===2);
let r1=openWindow(locked,[2],mix.tracks.left);
check('after bell2 ref and 5/6 survive',JSON.stringify(r1.alive.map(p=>p.left).sort())===JSON.stringify(['left-56','left-ref']));
let r2=openWindow(r1.session,[5],mix.tracks.left);
check('after bell5 only ref survives',r2.alive.length===1&&r2.alive[0].left==='left-ref');
session=r2.session;

// Alternative: single 2..5 window also settles it.
const oneShot=openWindow(beginSession(pkg,rebuilt.pairs),[2,3,4,5],mix.tracks.left);
check('single 2..5 window settles',oneShot.alive.length===1&&oneShot.alive[0].left==='left-ref');

// Save + resume session against real samples.
writeFileSync(out+'/pkg.json',savePackage(pkg));
writeFileSync(out+'/session.json',saveSession(pkg,session,{maxWindows:8,maxBells:8}));
const pkg2=openPackage(readFileSync(out+'/pkg.json','utf8'));
const stored=openSession(pkg2,readFileSync(out+'/session.json','utf8'));
const resumed=resumeSession(pkg2,stored.arrivals);
check('resumed session re-judges to one pair',survivingPairs(resumed).length===1);

// Desk archive round trip.
writeFileSync(out+'/desk.json',saveDesk({leftRegistry:left,rightRegistry:right,mix}));
const desk=openDesk(readFileSync(out+'/desk.json','utf8'));
check('desk archive restores selection',JSON.stringify(desk.mix.selection)===JSON.stringify({left:'left-ref',right:'right-ref'}));

// Independent monitor: tamper bell2 sample 100 (-1000 -> +1000).
let monitor=mountMonitor(pkg2);
const tampered=new Int16Array(mix.tracks.left);tampered[2*BLOCK+100]=1000;
const reject=verifyWitness(monitor,'left',tampered);
check('monitor rejects tampered wave',reject.verdict==='reject');
check('monitor locates bell2 sample100',reject.locate.block===2&&reject.locate.inBlock===100&&reject.locate.expected===-1000&&reject.locate.actual===1000);
writeFileSync(out+'/monitor-reject.json',saveMonitorRecord({side:'left',result:reject,witnessHash:'x'}));

// Feed the same real windows, then the exact reference signs.
monitor=stageArrival(monitor,{side:'left',positions:[2],samples:mix.tracks.left.slice(2*BLOCK,3*BLOCK)});
monitor=stageArrival(monitor,{side:'left',positions:[5],samples:mix.tracks.left.slice(5*BLOCK,6*BLOCK)});
check('monitor arrivals narrow to one pair',rebuildTargets(monitor).alive.length===1);
const sign=verifyWitness(monitor,'left',mix.tracks.left);
check('monitor signs reference',sign.verdict==='sign');
const evidence=signedWave(monitor,'left',sign);
check('signed wave is the real track',equalSamples(evidence.samples,mix.tracks.left));
writeFileSync(out+'/signed-left.wav',Buffer.from(encodeWav(evidence.samples)));
check('signed WAV re-parses',parseWav(new Uint8Array(readFileSync(out+'/signed-left.wav'))).samples.length===8*BLOCK);

// Pending must not fabricate a definite track.
const fresh=mountMonitor(pkg2);
const pending=verifyWitness(fresh,'left',mix.tracks.left);
check('unresolved reference is pending, not signed',pending.verdict==='pending');
let threw=false;try{signedWave(fresh,'left',pending);}catch{threw=true;}
check('pending produces no exportable track',threw);

console.log(log.join('\n'));
console.log(`\nSMOKE OK: ${log.length} checks, artifacts in ${out}/`);
