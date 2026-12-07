// Mixing-room PCM primitives: native mono PCM16 WAV at 8000 Hz, 160-sample bells.
export const RATE=8000;
export const BLOCK=160;
export const HALF=80;
export const MAX_BLOCKS=8;
export const PCM_MIN=-32768;
export const PCM_MAX=32767;

export function isInt16(value){return Number.isInteger(value)&&value>=PCM_MIN&&value<=PCM_MAX;}

export function blockCount(samples){
  if(!(samples instanceof Int16Array)) throw Error('PCM must be an Int16Array.');
  return samples.length/BLOCK;
}

// Strict little-endian PCM16 mono 8000 Hz reader. Chunks are walked rather than
// assumed to sit at fixed offsets, so extra LIST/fact chunks cannot confuse it.
export function parseWav(bytes){
  const b=bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes instanceof Uint8Array?bytes:null;
  if(!b||b.byteLength<44) throw Error('Not a WAV file.');
  const dv=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const tag=at=>String.fromCharCode(b[at],b[at+1],b[at+2],b[at+3]);
  if(tag(0)!=='RIFF'||tag(8)!=='WAVE') throw Error('Not a RIFF/WAVE file.');
  let p=12,fmt=null,dataLen=0,dataAt=-1;
  while(p+8<=b.byteLength){
    const id=tag(p),size=dv.getUint32(p+4,true);
    if(id==='fmt ')fmt={tag:p,size};
    if(id==='data'){dataAt=p+8;dataLen=size;break;}
    p+=8+size+(size&1);
  }
  if(!fmt||dataAt<0) throw Error('WAV is missing fmt or data chunk.');
  const f=fmt.tag;
  const format=dv.getUint16(f+8,true),channels=dv.getUint16(f+10,true);
  const rate=dv.getUint32(f+12,true),bits=dv.getUint16(f+22,true);
  if(format!==1) throw Error('Only uncompressed PCM (format 1) is accepted.');
  if(channels!==1) throw Error('Only mono WAV is accepted.');
  if(rate!==RATE) throw Error(`Only ${RATE} Hz WAV is accepted.`);
  if(bits!==16) throw Error('Only 16-bit PCM WAV is accepted.');
  const frames=Math.min(dataLen, b.byteLength-dataAt)>>1;
  const samples=new Int16Array(frames);
  for(let i=0;i<frames;i++) samples[i]=dv.getInt16(dataAt+2*i,true);
  return {rate,channels,bits,samples};
}

export function encodeWav(samples){
  if(!(samples instanceof Int16Array)) throw Error('PCM must be an Int16Array.');
  const bytes=new Uint8Array(44+samples.length*2),dv=new DataView(bytes.buffer);
  const put=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);};
  put(0,'RIFF');dv.setUint32(4,bytes.length-8,true);put(8,'WAVE');
  put(12,'fmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);
  dv.setUint32(24,RATE,true);dv.setUint32(28,RATE*2,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);
  put(36,'data');dv.setUint32(40,samples.length*2,true);
  samples.forEach((v,i)=>dv.setInt16(44+2*i,v,true));
  return bytes.buffer;
}

export function roundTrip(samples){return parseWav(encodeWav(samples)).samples;}

export function sliceBlocks(samples,start,count=1){
  const total=blockCount(samples);
  if(!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<1||start+count>total)
    throw Error('Bell positions are out of the recorded tape.');
  return samples.slice(start*BLOCK,(start+count)*BLOCK);
}

// A usable track fragment: 1..8 complete 160-sample bells, block aligned.
export function validateTrack(samples,{min=1,max=MAX_BLOCKS}={}){
  if(!(samples instanceof Int16Array)) throw Error('PCM must be an Int16Array.');
  if(samples.length===0||samples.length%BLOCK!==0) throw Error('Tracks must contain whole 160-sample bells.');
  const n=blockCount(samples);
  if(n<min||n>max) throw Error(`Tracks hold ${min} to ${max} bells; this one has ${n}.`);
  return n;
}

export function noteStarts(samples){
  const n=blockCount(samples),out=[];
  for(let i=0;i<n;i++)out.push(samples[i*BLOCK]);
  return out;
}

export function fullPeak(samples){
  let peak=0;
  for(const v of samples)peak=Math.max(peak,Math.abs(v));
  return peak;
}

export function equalSamples(a,b){
  if(!(a instanceof Int16Array)||!(b instanceof Int16Array)||a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}

export function copySamples(samples){return new Int16Array(samples);}

// Sample-wise sum. Overflow outside PCM16 is reported, never silently clipped.
export function sumTracks(left,right){
  if(!(left instanceof Int16Array)||!right instanceof Int16Array||left.length!==right.length)
    throw Error('Two equal-length mono tracks are required for a mix.');
  const out=new Int16Array(left.length);
  for(let i=0;i<left.length;i++){
    const v=left[i]+right[i];
    if(!isInt16(v)){const err=Error('Mix would exceed PCM16; both original tracks are kept and no clipped mix is written.');
      err.code='pcm-overflow';err.at=i;err.left=left[i];err.right=right[i];err.sum=v;throw err;}
    out[i]=v;
  }
  return out;
}

// Non-throwing check used by exhaustive joint-candidate filtering.
export function sumsTo(left,right,mix){
  if(left.length!==right.length||left.length!==mix.length)return false;
  for(let i=0;i<left.length;i++){
    const v=left[i]+right[i];
    if(!isInt16(v)||v!==mix[i])return false;
  }
  return true;
}

export function subtractTracks(mix,left){
  if(mix.length!==left.length)throw Error('Mix and track lengths differ.');
  const out=new Int16Array(mix.length);
  for(let i=0;i<mix.length;i++){
    const v=mix[i]-left[i];
    if(!isInt16(v)){const err=Error('Subtraction left PCM16 range.');err.code='pcm-overflow';throw err;}
    out[i]=v;
  }
  return out;
}

// FNV-1a over the little-endian sample bytes: identity of an actual waveform.
export function waveformHash(samples){
  let h=0x811c9dc5;
  const mixIn=(v)=>{h=Math.imul(h^(v&255),16777619)>>>0;h=Math.imul(h^((v>>8)&255),16777619)>>>0;};
  mixIn(samples.length&255);mixIn((samples.length>>8)&255);
  for(const v of samples)mixIn(v);
  return ('00000000'+h.toString(16)).slice(-8);
}

export function firstMismatch(expected,actual){
  const n=Math.min(expected.length,actual.length);
  for(let i=0;i<n;i++)if(expected[i]!==actual[i])
    return {sample:i,block:Math.floor(i/BLOCK),inBlock:i%BLOCK,expected:expected[i],actual:actual[i]};
  if(expected.length!==actual.length)
    return {sample:n,block:Math.floor(n/BLOCK),inBlock:n%BLOCK,
      expected:expected[n]??null,actual:actual[n]??null,length:true,
      expectedLength:expected.length,actualLength:actual.length};
  return null;
}
