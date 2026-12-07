// Save / resume for the mixing room. Int16 samples are stored as plain
// numbers; a hash manifest detects tampering. On reopen every judgment is
// rebuilt from the actual samples - cached labels are display-only.
import {waveformHash} from './pcm.mjs';
import {validatePackage} from './mixer.mjs';

function samplesToJson(samples){return Array.from(samples);}
function samplesFromJson(arr,label){
  if(!Array.isArray(arr)||arr.some(v=>!Number.isInteger(v)||v<-32768||v>32767))
    throw Error(`Corrupt sample data in ${label}.`);
  return new Int16Array(arr);
}

function hashManifest(parts){
  let h=0x811c9dc5;
  const fold=s=>{for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619)>>>0;};
  for(const part of parts){fold(JSON.stringify(part));fold('|');}
  return ('00000000'+h.toString(16)).slice(-8);
}

// Sending-room archive: keeps the real two tracks and the actual selection.
export function saveDesk(room){
  const {mix}=room;
  const leftRegistry=room.leftRegistry??room.left;
  const rightRegistry=room.rightRegistry??room.right;
  const payload={
    schema:'chime-mix-desk/1',
    blocks:mix.blocks,
    selection:mix.selection,
    mix:samplesToJson(mix.mix),mixHash:mix.hash,
    leftTrack:samplesToJson(mix.tracks.left),rightTrack:samplesToJson(mix.tracks.right),
    left:registryToJson(leftRegistry),right:registryToJson(rightRegistry),
  };
  payload.manifest=hashManifest([payload.selection,payload.mix,payload.leftTrack,payload.rightTrack,payload.left,payload.right]);
  return JSON.stringify(payload,null,2)+'\n';
}

function registryToJson(registry){
  return {side:registry.side,blocks:registry.blocks,
    items:registry.items.map(c=>({name:c.name,hash:c.hash,rule:c.rule,samples:samplesToJson(c.samples)}))};
}

export function openDesk(text){
  const x=JSON.parse(text);
  if(x.schema!=='chime-mix-desk/1')throw Error('Unknown mixing-room desk archive.');
  const manifest=hashManifest([x.selection,x.mix,x.leftTrack,x.rightTrack,x.left,x.right]);
  if(manifest!==x.manifest)throw Error('Desk archive manifest mismatch; records were altered.');
  const mix={blocks:x.blocks,
    mix:samplesFromJson(x.mix,'mix'),
    selection:x.selection,hash:x.mixHash,
    tracks:{left:samplesFromJson(x.leftTrack,'left track'),
            right:samplesFromJson(x.rightTrack,'right track')}};
  if(waveformHash(mix.mix)!==x.mixHash)throw Error('Mix hash disagrees with stored samples.');
  const leftRegistry=registryFromJson(x.left),rightRegistry=registryFromJson(x.right);
  return {leftRegistry,rightRegistry,mix};
}

function registryFromJson(j){
  return {side:j.side,blocks:j.blocks,
    items:j.items.map(c=>{
      const samples=samplesFromJson(c.samples,c.name);
      if(waveformHash(samples)!==c.hash)throw Error(`Candidate ${c.name} was altered.`);
      return Object.freeze({name:c.name,rule:c.rule,hash:c.hash,samples});
    })};
}

// Receiver package archive (what the window desk and monitor are allowed).
export function savePackage(pkg){
  const payload={
    schema:'chime-mix-package/1',blocks:pkg.blocks,mixHash:pkg.mixHash,
    mix:samplesToJson(pkg.mix),
    left:publicToJson(pkg.left),right:publicToJson(pkg.right),
  };
  payload.manifest=hashManifest([payload.mixHash,payload.mix,payload.left,payload.right]);
  return JSON.stringify(payload,null,2)+'\n';
}
function publicToJson(side){
  return {side:side.side,blocks:side.blocks,
    candidates:side.candidates.map(c=>({name:c.name,hash:c.hash,rule:c.rule,wav:samplesToJson(c.wav)}))};
}

export function openPackage(text){
  const x=JSON.parse(text);
  if(x.schema!=='chime-mix-package/1')throw Error('Unknown receiver package archive.');
  const manifest=hashManifest([x.mixHash,x.mix,x.left,x.right]);
  if(manifest!==x.manifest)throw Error('Receiver package manifest mismatch; evidence was altered.');
  const pkg={
    schema:x.schema,blocks:x.blocks,mixHash:x.mixHash,
    mix:samplesFromJson(x.mix,'mix'),
    left:publicFromJson(x.left),right:publicFromJson(x.right),
  };
  validatePackage(pkg); // re-checks every waveform hash and mix hash
  return pkg;
}
function publicFromJson(j){
  return {side:j.side,blocks:j.blocks,
    candidates:j.candidates.map(c=>{
      const wav=samplesFromJson(c.wav,c.name);
      if(waveformHash(wav)!==c.hash)throw Error(`Public candidate ${c.name} was changed.`);
      return Object.freeze({name:c.name,hash:c.hash,rule:c.rule,wav});
    })};
}

// Window-session archive: package reference plus only actually arrived singles.
export function saveSession(pkg,session,caps){
  const payload={
    schema:'chime-mix-session/1',mixHash:pkg.mixHash,caps:caps||null,
    arrived:session.arrived.map(t=>({positions:[...t.positions],at:take_at(t),samples:samplesToJson(t.samples)})),
    locked:session.locked?session.locked.map(w=>({positions:[...w.positions]})):null,
    step:session.step,
  };
  payload.manifest=hashManifest([payload.mixHash,payload.arrived,payload.locked,payload.step]);
  return JSON.stringify(payload,null,2)+'\n';
}
const take_at=t=>t.at;

export function openSession(pkg,text){
  const x=JSON.parse(text);
  if(x.schema!=='chime-mix-session/1')throw Error('Unknown window-session archive.');
  if(x.mixHash!==pkg.mixHash)throw Error('Session belongs to a different receiver package.');
  const manifest=hashManifest([x.mixHash,x.arrived,x.locked,x.step]);
  if(manifest!==x.manifest)throw Error('Session manifest mismatch; arrivals were altered.');
  return {
    caps:x.caps,
    arrivals:x.arrived.map(a=>({positions:a.positions,at:a.at,samples:samplesFromJson(a.samples,'arrival')})),
    locked:x.locked,step:x.step,
  };
}

// Monitor verdict archive (no fabricated pending tracks).
export function saveMonitorRecord({side,result,witnessHash}){
  const payload={schema:'chime-monitor/1',side,witnessHash,
    verdict:result.verdict,matches:result.matches,mismatches:result.mismatches,
    locate:result.locate??null,starts:result.starts??null,peak:result.peak??null};
  payload.manifest=hashManifest([payload.side,payload.witnessHash,payload.verdict,payload.matches,payload.mismatches]);
  return JSON.stringify(payload,null,2)+'\n';
}
