import {replay} from './reel.mjs';
import {authenticate,restoreReceipt,verdict} from './receive.mjs';

export function save(run,source,receipt){return JSON.stringify({schema:'chime-codec/1',run,source,receipt},null,2)+'\n';}

export function open(text){
  const x=JSON.parse(text);
  if(x.schema!=='chime-codec/1') throw Error('The old count has no real note positions.');
  const run=replay(x.run),source=x.source&&authenticate(x.source);
  if(source&&JSON.stringify(run)!==JSON.stringify(source.run)) throw Error('The current reel and source seal differ.');
  const receipt=x.receipt&&restoreReceipt(source,x.receipt);
  return {run,source,receipt};
}

const csv=rows=>rows.map(row=>row.map(v=>v??'').join(',')).join('\n')+'\n';
export function sourceCsv(run){
  return csv([['lot','position','original_note','code','bit_start','bit_end'],...run.heard.map(note=>{
    const sent=run.sent[note.index];return [run.lot,note.index,note.letter,sent?.code,sent?.start,sent?.end];
  })]);
}

export function receivingCsv(source,receipt){
  const result=verdict(source,receipt);
  const decoded=new Map(receipt.decoder.decoded.map(note=>[note.ends,note.letter]));
  return csv([['seal','head','bit_index','signed_sample','local_tick','unclosed_prefix','decoded_note','verdict'],...receipt.takes.flatMap(rows=>rows.map(row=>
    [source.id,row.head,row.index,row.signal,row.tick,row.prefix,decoded.get(row.index),result]))]);
}

export function wav(amplitudes){
  const width=160;
  const buffer=new ArrayBuffer(44+width*amplitudes.length*2), values=new DataView(buffer), bytes=new Uint8Array(buffer);
  for(const [at,tag] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]){
    for(let offset=0;offset<tag.length;offset++) bytes[at+offset]=tag.charCodeAt(offset);
  }
  values.setUint32(4,bytes.length-8,true);values.setUint32(16,16,true);values.setUint16(20,1,true);
  values.setUint16(22,1,true);values.setUint32(24,8000,true);values.setUint32(28,16000,true);
  values.setUint16(32,2,true);values.setUint16(34,16,true);values.setUint32(40,bytes.length-44,true);
  amplitudes.forEach((a,i)=>{for(let j=0;j<width;j++) values.setInt16(44+2*(i*width+j),j<80?a:-a,true);});
  return buffer;
}

export const trackBits=run=>run.sent.map(e=>e.code).join('');
export const bitWave=bits=>wav(Array.from(bits,bit=>bit==='1'?4000:-4000));
export const noteWave=notes=>wav(notes.map(({letter})=>1000*(letter.charCodeAt(0)-64)));
