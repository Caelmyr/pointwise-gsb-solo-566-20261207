// Independent monitor desk. It opens a receiver package itself, rebuilds the
// audible compatible waveform set, then compares an externally imported WAV
// sample-by-sample against every still-compatible target track. A success
// label or summary from another page is never treated as evidence.
import {BLOCK,firstMismatch,fullPeak,noteStarts,parseWav,waveformHash} from './pcm.mjs';
import {rebuildFromPackage,samePackage,validatePackage} from './mixer.mjs';
import {beginSession,openWindow,survivingPairs} from './windows.mjs';

export function mountMonitor(pkg){
  validatePackage(pkg);
  const rebuilt=rebuildFromPackage(pkg);
  if(!rebuilt.pairs.length)throw Error('Contradiction: public candidates never sum to this mix.');
  const session=beginSession(pkg,rebuilt.pairs);
  return Object.freeze({pkg,rebuilt,session,arrivals:Object.freeze([])});
}

// Stage an actual recorded single-track fragment. Fragment position, overlap
// with earlier arrivals, block alignment and package identity are checked.
// Planned/draft window content without samples is rejected.
export function stageArrival(monitor,arrival){
  if(!arrival||!(arrival.samples instanceof Int16Array))
    throw Error('Only real recorded single-track fragments can be staged; drafts carry no audio.');
  if(!['left','right'].includes(arrival.side))throw Error('Arrival side must be left or right.');
  if(!Array.isArray(arrival.positions)||!arrival.positions.length)throw Error('Arrival needs concrete bell positions.');
  const contiguous=arrival.positions.every((p,i)=>i===0||p===arrival.positions[i-1]+1);
  if(!contiguous)throw Error('A staged fragment must be one contiguous window.');
  for(const p of arrival.positions)if(!Number.isInteger(p)||p<0||p>=monitor.pkg.blocks)throw Error('Arrival position is out of range.');
  if(arrival.samples.length!==arrival.positions.length*BLOCK)throw Error('Fragment length does not cover whole 160-sample bells.');
  for(const prior of monitor.arrivals){
    if(prior.side!==arrival.side)continue;
    if(prior.positions.some(p=>arrival.positions.includes(p)))
      throw Error(`Fragment overlaps an earlier ${arrival.side} arrival at the same bell.`);
    // Adjacent arrivals are fine; reversed/shifted ordering would misalign.
  }
  const ordered=[...monitor.arrivals,arrival].sort((a,b)=>a.positions[0]-b.positions[0]);
  return Object.freeze({...monitor,arrivals:Object.freeze(ordered)});
}

function sessionWithArrivals(monitor){
  let session=monitor.session;
  for(const arrival of monitor.arrivals.filter(a=>a.side==='left')){
    // openWindow validates against the shape; samples here are real evidence.
    const opened=openArrival(session,arrival);
    session=opened;
  }
  return session;
}

function openArrival(session,arrival){
  const full=new Int16Array(session.pkg.blocks*BLOCK);
  arrival.positions.forEach((p,k)=>full.set(arrival.samples.subarray(k*BLOCK,(k+1)*BLOCK),p*BLOCK));
  return openWindow(session,arrival.positions,full).session;
}

// Rebuild the set of whole compatible (left,right) waveforms from actual
// arrivals. Right-side arrivals constrain pairs through the sum relation.
export function rebuildTargets(monitor){
  let session=sessionWithArrivals(monitor);
  let alive=survivingPairs(session);
  const rightArrivals=monitor.arrivals.filter(a=>a.side==='right');
  if(rightArrivals.length){
    alive=alive.filter(pair=>{
      const right=monitor.pkg.right.candidates.find(c=>c.name===pair.right);
      return rightArrivals.every(a=>a.positions.every((pos,k)=>{
        for(let j=0;j<BLOCK;j++)
          if(right.wav[pos*BLOCK+j]!==a.samples[k*BLOCK+j])return false;
        return true;
      }));
    });
  }
  return {session,alive};
}

// Target track waveforms on the chosen side that still belong to a compatible pair.
export function targetWaves(monitor,side){
  if(!['left','right'].includes(side))throw Error('Choose the left or right track to verify.');
  const {alive}=rebuildTargets(monitor);
  const map=new Map();
  for(const pair of alive){
    const c=monitor.pkg[side].candidates.find(x=>x.name===pair[side]);
    if(!map.has(c.hash))map.set(c.hash,{name:c.name,hash:c.hash,samples:c.wav,pairs:[]});
    map.get(c.hash).pairs.push(`${pair.left}+${pair.right}`);
  }
  return [...map.values()];
}

// Import a WAV to verify. Format must be a same-spec mono PCM16 tape.
export function importWitness(bytes){
  const parsed=parseWav(bytes);
  return {samples:parsed.samples,hash:waveformHash(parsed.samples),
    starts:noteStarts(parsed.samples),peak:fullPeak(parsed.samples)};
}

// sign: matches ALL targets -> sign; matches NONE -> reject; subset -> pending.
export function verifyWitness(monitor,side,witnessSamples){
  if(!(witnessSamples instanceof Int16Array))throw Error('Imported witness WAV samples are missing.');
  if(witnessSamples.length!==monitor.pkg.blocks*BLOCK)
    throw Error('Witness WAV length does not match the tape under verification.');
  const targets=targetWaves(monitor,side);
  if(!targets.length)return {verdict:'reject',reason:'No compatible target track remains.',matches:[],mismatches:[]};
  const matches=[],mismatches=[];
  for(const t of targets){
    const at=firstMismatch(t.samples,witnessSamples);
    if(at===null)matches.push(t);
    else mismatches.push({target:t.name,hash:t.hash,...at});
  }
  if(matches.length===targets.length)
    return {verdict:'sign',side,matches:matches.map(t=>({name:t.name,hash:t.hash,pairs:t.pairs})),mismatches:[]};
  if(matches.length===0)
    return {verdict:'reject',side,matches:[],mismatches,
      locate:mismatches[0],starts:noteStarts(witnessSamples),peak:fullPeak(witnessSamples)};
  return {verdict:'pending',side,
    matches:matches.map(t=>({name:t.name,hash:t.hash,pairs:t.pairs})),
    mismatches,available:targets.map(t=>t.name)};
}

// The signed/provable track is a real audible, downloadable waveform. Pending
// evidence must not fabricate a definite track, so only a fully signed result
// exposes the target samples.
export function signedWave(monitor,side,result){
  if(result.verdict!=='sign'||result.matches.length!==1)
    throw Error('Only a uniquely signed track can be exported as evidence.');
  const targets=targetWaves(monitor,side);
  const t=targets.find(x=>x.hash===result.matches[0].hash);
  if(!t)throw Error('Signed target is no longer compatible with current arrivals.');
  return {name:t.name,hash:t.hash,samples:t.samples};
}

export function packageUnchanged(monitor,pkg){return samePackage(monitor.pkg,pkg);}
