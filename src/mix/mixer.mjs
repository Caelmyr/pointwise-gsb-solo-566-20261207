// Sending desk: chooses one left and one right named version and renders the
// actual mono master mix. Selected names and unopened single-track samples are
// kept out of the receiver package.
import {findCandidate,jointCandidates} from './candidates.mjs';
import {copySamples,equalSamples,sumTracks,waveformHash} from './pcm.mjs';

export function createMix(leftRegistry,rightRegistry,leftName,rightName){
  if(leftRegistry.blocks!==rightRegistry.blocks)throw Error('The two sides hold different bell counts.');
  const left=findCandidate(leftRegistry,leftName),right=findCandidate(rightRegistry,rightName);
  if(left.samples.length!==right.samples.length)throw Error('Chosen versions differ in length.');
  let mix;
  try{mix=sumTracks(left.samples,right.samples);}
  catch(error){
    if(error.code==='pcm-overflow'){
      error.message=`Invalid mix (sample ${error.at}: ${error.left}+${error.right}=${error.sum} outside PCM16). Both original tracks are preserved unchanged.`;
    }
    throw error;
  }
  return {
    blocks:leftRegistry.blocks,
    mix:copySamples(mix),
    selection:Object.freeze({left:leftName,right:rightName}),
    tracks:Object.freeze({left:copySamples(left.samples),right:copySamples(right.samples)}),
    hash:waveformHash(mix),
  };
}

// What the listening window desk is allowed to see: the actual mix plus public
// candidate rules / WAV waveforms. No selection names, no raw private tracks.
export function receiverPackage(room){
  const {mix}=room;
  const leftRegistry=room.leftRegistry??room.left;
  const rightRegistry=room.rightRegistry??room.right;
  return Object.freeze({
    schema:'chime-mix-package/1',
    blocks:mix.blocks,
    mix:copySamples(mix.mix),
    mixHash:mix.hash,
    left:publicSide(leftRegistry),
    right:publicSide(rightRegistry),
  });
}

function publicSide(registry){
  return Object.freeze({
    side:registry.side,blocks:registry.blocks,
    candidates:registry.items.map(c=>Object.freeze({
      name:c.name,hash:c.hash,rule:c.rule?Object.freeze({...c.rule}):null,
      wav:copySamples(c.samples),
    })),
  });
}

// Receiver-side rebuild: derive every joint candidate itself from the package.
export function rebuildFromPackage(pkg){
  validatePackage(pkg);
  const left=emptyFromPublic(pkg.left),right=emptyFromPublic(pkg.right);
  const pairs=jointCandidates(pkg.mix,left,right);
  return {package:pkg,left,right,pairs};
}

export function validatePackage(pkg){
  if(!pkg||pkg.schema!=='chime-mix-package/1')throw Error('This is not a mixing-room receiver package.');
  if(!(pkg.mix instanceof Int16Array))throw Error('Package master mix is missing.');
  if(pkg.mix.length!==pkg.blocks*160)throw Error('Package mix length disagrees with its bell count.');
  for(const side of ['left','right']){
    const p=pkg[side];
    if(!p||p.side!==side||!Array.isArray(p.candidates)||!p.candidates.length)throw Error(`Public ${side} candidates are missing.`);
    for(const c of p.candidates){
      if(!(c.wav instanceof Int16Array)||c.wav.length!==pkg.blocks*160)throw Error(`Public ${side} candidate ${c?.name} has the wrong waveform shape.`);
      if(waveformHash(c.wav)!==c.hash)throw Error(`Public ${side} candidate ${c.name} was changed after sealing.`);
    }
  }
  if(waveformHash(pkg.mix)!==pkg.mixHash)throw Error('Package master mix was changed after sealing.');
}

function emptyFromPublic(publicSide){
  let registry={side:publicSide.side,blocks:publicSide.blocks,items:[]};
  for(const c of publicSide.candidates){
    registry={...registry,items:[...registry.items,
      Object.freeze({name:c.name,rule:c.rule,hash:c.hash,samples:copySamples(c.wav)})]};
  }
  return registry;
}

// Staged receipts must reference this exact package; a swapped package or
// candidate version cannot silently inherit already-arrived evidence.
export function samePackage(a,b){
  return !!a&&!!b&&a.mixHash===b.mixHash
    &&a.left.candidates.length===b.left.candidates.length
    &&a.right.candidates.length===b.right.candidates.length
    &&a.left.candidates.every((c,i)=>c.hash===b.left.candidates[i].hash&&c.name===b.left.candidates[i].name)
    &&a.right.candidates.every((c,i)=>c.hash===b.right.candidates[i].hash&&c.name===b.right.candidates[i].name);
}

export function proveReconstruction(mix,leftTrack){
  // mix - left must equal the real right track sample for sample.
  const right=new Int16Array(mix.length);
  for(let i=0;i<mix.length;i++){
    const v=mix[i]-leftTrack[i];
    if(v<-32768||v>32767)throw Error('Reconstruction left PCM16 range.');
    right[i]=v;
  }
  const check=sumTracks(leftTrack,right);
  if(!equalSamples(check,mix))throw Error('Subtracted track does not rebuild the actual mix.');
  return right;
}
