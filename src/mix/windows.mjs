// Listening window desk. Windows expose actual LEFT-track samples for one
// contiguous run of complete 160-sample bells. Joint candidates are whole
// (left,right) waveform pairs filtered sample-wise against the actual mix;
// per-bell independent assembly never counts as a joint candidate.
import {BLOCK,equalSamples} from './pcm.mjs';
import {jointCandidates} from './candidates.mjs';

export function beginSession(pkg,pairs){
  if(!Array.isArray(pairs)||pairs.length===0)throw Error('No joint candidate matches this mix: contradiction.');
  return Object.freeze({
    pkg,pairs:freezePairs(pairs),
    arrived:Object.freeze([]), // {positions:[...], at:step, samples:Int16Array(per block)}
    opened:Object.freeze([]),  // sorted opened bell positions
    locked:null,               // planned windows: [{positions:[...]}], records no audio
    step:0,
  });
}

function freezePairs(pairs){return Object.freeze(pairs.map(p=>Object.freeze({...p})));}

function blockMatches(pkg,pair,pos,takeSamples,takePositions){
  const left=pkg.left.candidates.find(c=>c.name===pair.left);
  const right=pkg.right.candidates.find(c=>c.name===pair.right);
  const slot=takePositions.indexOf(pos);
  for(let j=0;j<BLOCK;j++){
    const i=pos*BLOCK+j;
    if(left.wav[i]!==takeSamples[slot*BLOCK+j])return false;
    const v=left.wav[i]+right.wav[i];
    if(v<-32768||v>32767||v!==pkg.mix[i])return false;
  }
  return true;
}

// Pairs still compatible under the current real arrivals.
export function survivingPairs(session){
  return session.pairs.filter(pair=>session.arrived.every(take=>
    take.positions.every(pos=>blockMatches(session.pkg,pair,pos,take.samples,take.positions))));
}

// Runs of still-unopened contiguous bell positions; opened bells cannot bridge
// a new window.
export function availableRuns(opened,n){
  const set=new Set(opened),runs=[];
  let start=-1;
  for(let i=0;i<=n;i++){
    if(i<n&&!set.has(i)){if(start<0)start=i;}
    else if(start>=0){rPush(runs,start,i-1);start=-1;}
  }
  return runs;
}
function rPush(runs,a,b){for(let len=1;len<=b-a+1;len++)for(let s=a;s+len-1<=b;s++)runs.push({positions:range(s,s+len-1)});}
const range=(a,b)=>Array.from({length:b-a+1},(_,k)=>a+k);

// A set of (not necessarily adjacent) bell positions separates two whole
// pairs if either side's waveform differs at at least one chosen bell.
export function distinguishes(positions,pairA,pairB,pkg){
  if(pairA.left===pairB.left&&pairA.right===pairB.right)return false;
  const la=pkg.left.candidates.find(c=>c.name===pairA.left),lb=pkg.left.candidates.find(c=>c.name===pairB.left);
  const ra=pkg.right.candidates.find(c=>c.name===pairA.right),rb=pkg.right.candidates.find(c=>c.name===pairB.right);
  return positions.some(pos=>{
    for(let j=0;j<BLOCK;j++){
      const i=pos*BLOCK+j;
      if(la.wav[i]!==lb.wav[i]||ra.wav[i]!==rb.wav[i])return true;
    }
    return false;
  });
}

function pairKey(p){return `${p.left}|${p.right}`;}

// Exhaustive over bell subsets (n<=8 => at most 256 subsets, <=16 pairs).
// A plan is feasible if the chosen new positions distinguish every pair of
// still-compatible joint candidates and they can be scheduled into windows
// within both caps using only contiguous unopened runs.
export function feasiblePlans(session,{maxWindows,maxBells}){
  if(!Number.isInteger(maxWindows)||maxWindows<1)throw Error('Window cap must be a positive integer.');
  if(!Number.isInteger(maxBells)||maxBells<1)throw Error('Bell exposure cap must be a positive integer.');
  const n=session.pkg.blocks,alive=survivingPairs(session);
  if(alive.length<=1)return []; // nothing left to distinguish
  const runs=availableRuns(session.opened,n);
  const plans=[];
  for(let mask=1;mask<(1<<n);mask++){
    const positions=[];for(let i=0;i<n;i++)if(mask&(1<<i))positions.push(i);
    if(session.opened.some(p=>positions.includes(p)))continue;
    if(positions.length>maxBells)continue;
    let ok=true;
    for(let a=0;a<alive.length&&ok;a++)for(let b=a+1;b<alive.length&&ok;b++)
      if(pairKey(alive[a])!==pairKey(alive[b])&&!distinguishes(positions,alive[a],alive[b],session.pkg))ok=false;
    if(!ok)continue;
    const windows=coverWithRuns(positions,runs);
    if(windows&&windows.length<=maxWindows)
      plans.push({positions,windows:windows.map(w=>({positions:[...w]})),windowCount:windows.length,bellCount:positions.length});
  }
  // Non-dominated front: no other feasible plan uses no more of both costs
  // and strictly less of one. Ties are broken deterministically.
  const dominated=new Set(plans.map((p,i)=>plans.some((q,j)=>j!==i&&
    q.windowCount<=p.windowCount&&q.bellCount<=p.bellCount&&
    (q.windowCount<p.windowCount||q.bellCount<p.bellCount))?i:-1).filter(i=>i>=0));
  const front=plans.filter((_,i)=>!dominated.has(i));
  front.sort((a,b)=>a.bellCount-b.bellCount||a.windowCount-b.windowCount||lex(a.positions,b.positions));
  return front;
}

function lex(a,b){for(let i=0;i<Math.min(a.length,b.length);i++)if(a[i]!==b[i])return a[i]-b[i];return a.length-b.length;}

// Greedy contiguous-run cover of an arbitrary position set.
function coverWithRuns(positions,runs){
  const need=new Set(positions),chosen=[];
  while(need.size){
    let best=null;
    for(const run of runs){
      const hit=run.positions.filter(p=>need.has(p));
      if(!hit.length)continue;
      // runs may contain already-accounted gaps; a window cannot include them,
      // so require the used hit positions to be themselves contiguous.
      if(!isContiguous(hit))continue;
      if(!best||hit.length>best.length)best=hit;
    }
    if(!best)return null;
    chosen.push(best);best.forEach(p=>need.delete(p));
  }
  return chosen;
}
const isContiguous=ps=>ps.every((p,i)=>i===0||p===ps[i-1]+1);

// Deterministic adopted plan on the Pareto front.
export function adoptPlan(session,caps){
  const front=feasiblePlans(session,caps);
  if(!front.length)return null;
  return front[0];
}

export function lockPlan(session,plan){
  if(!plan||!Array.isArray(plan.windows))throw Error('A concrete plan is required to lock.');
  const set=new Set(session.opened);
  for(const w of plan.windows){
    if(!isContiguous(w.positions))throw Error('A window must be one contiguous run.');
    if(w.positions.some(p=>set.has(p)))throw Error('Opened bells cannot be reused as a new window bridge.');
    w.positions.forEach(p=>set.add(p));
  }
  return {...session,locked:plan.windows.map(w=>({positions:[...w.positions]})),arrived:session.arrived,opened:session.opened};
}

// Really open one contiguous window against the actual (private) left track.
// plannedOnly drafts never provide samples.
export function openWindow(session,positions,leftTrack){
  if(!Array.isArray(positions)||!positions.length||!isContiguous(positions))throw Error('A window is one contiguous run of bells.');
  const set=new Set(session.opened);
  if(positions.some(p=>set.has(p)))throw Error('These bells were already opened.');
  for(const p of positions)if(!Number.isInteger(p)||p<0||p>=session.pkg.blocks)throw Error('Window position is out of range.');
  if(!(leftTrack instanceof Int16Array)||leftTrack.length!==session.pkg.blocks*BLOCK)throw Error('Real left-track samples are required to open a window.');
  const samples=new Int16Array(positions.length*BLOCK);
  positions.forEach((p,k)=>samples.set(leftTrack.subarray(p*BLOCK,(p+1)*BLOCK),k*BLOCK));
  const take=Object.freeze({positions:[...positions],at:session.step+1,samples});
  const next={...session,arrived:Object.freeze([...session.arrived,take]),
    opened:Object.freeze([...session.opened,...positions].sort((a,b)=>a-b)),
    locked:session.locked,step:session.step+1};
  return {session:next,alive:survivingPairs(next)};
}

// Re-judge locks and continuation after a mid-way cap change or an unplanned
// real recording. Already-arrived samples always stay.
export function rejudge(session,caps){
  const alive=survivingPairs(session);
  const front=alive.length>1?feasiblePlans(session,caps):[];
  const samePositions=(a,b)=>a.length===b.length&&a.every((p,i)=>p===b[i]);
  return {alive,front,
    locked:front.length&&session.locked&&session.locked.every(w=>front.some(p=>p.windows.some(q=>samePositions(q.positions,w.positions))))?session.locked:null};
}

// When no plan fits the caps: the real pairs still compatible plus observation
// groups that cannot be told apart using any feasible remaining opening.
export function noSolutionInfo(session,caps){
  const alive=survivingPairs(session);
  const groups=[];
  for(const p of alive){
    let g=groups.find(grp=>grp.every(q=>!distinguishes(availablePositions(session),p,q,session.pkg)));
    if(!g){g=[];groups.push(g);}
    g.push(p);
  }
  return {alive,observationGroups:groups,caps};
}
function availablePositions(session){
  const open=new Set(session.opened);
  return Array.from({length:session.pkg.blocks},(_,i)=>i).filter(i=>!open.has(i));
}

// Replay stored real arrivals onto a fresh package session. Judgement is
// recomputed from the actual samples; cached labels never decide anything.
export function resumeSession(pkg,storedArrivals){
  const {pairs}=rebuildJoint(pkg);
  let session=beginSession(pkg,pairs);
  for(const arrival of storedArrivals){
    const full=new Int16Array(pkg.blocks*BLOCK);
    arrival.positions.forEach((p,k)=>full.set(arrival.samples.subarray(k*BLOCK,(k+1)*BLOCK),p*BLOCK));
    session=openWindow(session,arrival.positions,full).session;
  }
  return session;
}

function rebuildJoint(pkg){
  const left={side:'left',blocks:pkg.blocks,items:pkg.left.candidates.map(c=>({name:c.name,samples:c.wav,hash:c.hash,rule:c.rule}))};
  const right={side:'right',blocks:pkg.blocks,items:pkg.right.candidates.map(c=>({name:c.name,samples:c.wav,hash:c.hash,rule:c.rule}))};
  return {pairs:jointCandidates(pkg.mix,left,right)};
}

// Independent per-bell acceptance (the explicitly wrong method): a side is
// accepted if each of its bells can be paired with *some* candidate bell.
// This can admit a side that is not any single registered version.
export function perBellLooseAccept(session,sideName,bellWaves){
  const side=session.pkg[sideName];
  return bellWaves.every((wave,pos)=>side.candidates.some(c=>
    equalSamples(c.wav.subarray(pos*BLOCK,(pos+1)*BLOCK),wave)));
}
