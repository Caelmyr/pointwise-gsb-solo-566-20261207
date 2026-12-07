import {heads,join,readPulse} from './stock.mjs';
import {consume,freshDecoder} from './tree.mjs';
import {seal} from './reel.mjs';

export function authenticate(loaded){
  const rebuilt=seal(loaded?.run);
  if(JSON.stringify(rebuilt)!==JSON.stringify(loaded)) throw Error('This is not the original physical seal.');
  return rebuilt;
}

export function mount(loaded,station){
  if(!Object.hasOwn(heads,station)) throw Error('Unknown reader.');
  const pack=authenticate(loaded);
  return {lot:pack.run.lot,source:pack.id,station,takes:[],decoder:freshDecoder()};
}

export function scan(pack,receipt){
  if(pack?.id!==receipt.source||pack.run.lot!==receipt.lot) throw Error('Wrong seal or source batch.');
  const half=receipt.takes.length;
  if(half>1) throw Error('Both physical heads were already read.');
  const start=half===0?0:join;
  const end=half===0?join:pack.bits.length;
  let decoder=receipt.decoder;
  const rows=[];
  for(let i=start;i<end;i++){
    const {signal,tick}=readPulse(receipt.station,i,pack.bits[i]);
    decoder=consume(pack.run.plate.book,decoder,signal);
    rows.push({index:i,signal,tick,head:`${receipt.station}/${half+1}`,prefix:decoder.prefix});
  }
  return {...receipt,takes:[...receipt.takes,rows],decoder};
}

export function verdict(pack,receipt){
  if(receipt.takes.length<2||receipt.decoder.missing!==null) return 'Pending';
  const actual=receipt.decoder.decoded.map(entry=>entry.letter).join('');
  const expected=pack.run.heard.map(entry=>entry.letter).join('');
  return actual===expected&&receipt.decoder.prefix===''?'Accepted':'Rejected';
}

export function restoreReceipt(pack,receipt){
  if(!Array.isArray(receipt?.takes)||receipt.takes.length>2) throw Error('Invalid receiving log.');
  const rebuilt=receipt.takes.reduce(memo=>scan(pack,memo),mount(pack,receipt.station));
  if(JSON.stringify(rebuilt)!==JSON.stringify(receipt)) throw Error('Original readings do not match this physical reader, source or position.');
  return rebuilt;
}
