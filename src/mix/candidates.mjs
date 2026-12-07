// Named candidate versions per side. Each candidate is a complete real
// waveform (whole 160-sample bells, signs preserved). Reorderings move whole
// bells; a bell is never reduced to its first sample or to a note-name table.
import {BLOCK,copySamples,equalSamples,validateTrack,waveformHash} from './pcm.mjs';

export const MAX_CANDIDATES=4;
export const SIDES=['left','right'];

export function emptyRegistry(side,blocks=null){
  if(!SIDES.includes(side))throw Error('Unknown side.');
  if(blocks!==null&&(!Number.isInteger(blocks)||blocks<1||blocks>8))throw Error('Invalid bell count.');
  return {side,blocks,items:[]};
}

function fit(registry,samples){
  const n=validateTrack(samples);
  if(registry.blocks===null)registry.blocks=n;
  else if(registry.blocks!==n)throw Error(`This side already holds ${registry.blocks}-bell candidates.`);
  return n;
}

function add(registry,name,samples,rule){
  if(typeof name!=='string'||!name.trim())throw Error('Candidates need a real name.');
  if(registry.items.some(c=>c.name===name))throw Error(`Candidate ${name} already exists.`);
  if(registry.items.length>=MAX_CANDIDATES)throw Error(`At most ${MAX_CANDIDATES} named candidates per side.`);
  fit(registry,samples);
  const stored=copySamples(samples);
  const item=Object.freeze({name,rule:rule||null,hash:waveformHash(stored),samples:stored});
  return {...registry,items:[...registry.items,item]};
}

// Register a full mono PCM16 tape (read from the original page or imported).
export function addCandidate(registry,name,samples,rule=null){
  return add(registry,name,samples,rule);
}

// Register a version made by permuting whole bell positions of an existing
// fragment. order is the source bell index taken at each destination slot.
export function addReordered(registry,name,sourceName,order,extra=null){
  const source=registry.items.find(c=>c.name===sourceName);
  if(!source)throw Error(`Source candidate ${sourceName} is not registered.`);
  const n=registry.blocks;
  if(!Array.isArray(order)||order.length!==n||new Set(order).size!==n
     ||order.some(i=>!Number.isInteger(i)||i<0||i>=n))
    throw Error('A reordering must be a permutation of every bell position.');
  const out=new Int16Array(n*BLOCK);
  order.forEach((src,dst)=>out.set(source.samples.subarray(src*BLOCK,(src+1)*BLOCK),dst*BLOCK));
  const rule=Object.freeze({kind:'reorder',source:sourceName,order:[...order],...(extra||{})});
  return add(registry,name,out,rule);
}

export function findCandidate(registry,name){
  const item=registry.items.find(c=>c.name===name);
  if(!item)throw Error(`Candidate ${name} is not registered on the ${registry.side} side.`);
  return item;
}

export function equalWaves(a,b){return equalSamples(a.samples,b.samples);}

// All (left,right) candidate-name pairs whose full waveforms sum to the mix.
// Pairs are checked sample-by-sample over the whole tape: per-bell independent
// assembly cannot enter this list.
export function jointCandidates(mix,leftRegistry,rightRegistry){
  if(leftRegistry.blocks!==rightRegistry.blocks)throw Error('The two sides hold different bell counts.');
  const pairs=[];
  for(const l of leftRegistry.items)for(const r of rightRegistry.items){
    let ok=l.samples.length===mix.length;
    for(let i=0;ok&&i<mix.length;i++){
      const v=l.samples[i]+r.samples[i];
      if(v<-32768||v>32767||v!==mix[i])ok=false;
    }
    if(ok)pairs.push({left:l.name,right:r.name,leftHash:l.hash,rightHash:r.hash});
  }
  return pairs;
}

// Collapse named pairs onto identical audible waveform pairs. No version name
// is guessed from audio; only actual waveform hashes are used.
export function audiblePairs(pairs,leftRegistry,rightRegistry){
  const seen=new Map();
  for(const p of pairs){
    const key=`${p.leftHash}|${p.rightHash}`;
    if(!seen.has(key))seen.set(key,{leftHash:p.leftHash,rightHash:p.rightHash,
      left:findCandidate(leftRegistry,p.left).samples,right:findCandidate(rightRegistry,p.right).samples,names:[]});
    seen.get(key).names.push(`${p.left}+${p.right}`);
  }
  return [...seen.values()];
}

export function registrySummary(registry){
  return {side:registry.side,blocks:registry.blocks,
    items:registry.items.map(c=>({name:c.name,hash:c.hash,rule:c.rule}))};
}
