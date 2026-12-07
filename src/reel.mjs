import {notes,sourceNote} from './stock.mjs';
import {physicalBook} from './tree.mjs';

export function begin(roll, lot=crypto.randomUUID()){
  notes(roll);
  if(typeof lot!=='string'||lot.length<8) throw Error('Original reel identity missing.');
  return {lot,roll,heard:[],anchor:null,plate:null,sent:[]};
}

export function hear(run){
  if(run.anchor)throw Error('Original reel is already locked.');
  return {...run,heard:[...run.heard,sourceNote(run.roll,run.heard.length)]};
}

export function anchor(run){
  if(run.heard.length!==notes(run.roll).length||run.anchor)throw Error('Record the whole actual reel before fixing A.');
  return {...run,anchor:{letter:'A',word:'00'}};
}

export function install(run,lengths){
  if(!run.anchor||run.plate) throw Error('Lock the real first leaf and use a clean version for another plate.');
  return {...run,plate:{lengths:[...lengths],book:physicalBook(lengths)}};
}

export function transmit(run){
  if(!run.plate||run.sent.length>=run.heard.length) throw Error('No remaining original note can be sent.');
  const source=run.heard[run.sent.length];
  const left=run.sent.at(-1)?.end??0;
  const code=run.plate.book[source.letter];
  return {...run,sent:[...run.sent,{...source,code,start:left,end:left+code.length}]};
}

export function replay(raw){
  if(!raw||!Array.isArray(raw.heard)||!Array.isArray(raw.sent)) throw Error('Invalid physical reel log.');
  let run=begin(raw.roll,raw.lot);
  for(const _ of raw.heard) run=hear(run);
  if(raw.anchor)run=anchor(run);
  if(raw.plate)run=install(run,raw.plate.lengths);
  for(const _ of raw.sent)run=transmit(run);
  if(JSON.stringify(run)!==JSON.stringify(raw)) throw Error('Original take, plate or transmitted positions were altered.');
  return run;
}

export function seal(run){
  const finished=replay(run);
  if(!finished.plate||!finished.sent.length||finished.sent.length!==finished.heard.length)throw Error('Every real note must have been transmitted.');
  const bits=finished.sent.map(row=>row.code).join('');
  let hash=2166136261;
  for(const char of JSON.stringify(finished))hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
  return {id:`CC-${hash.toString(16).padStart(8,'0')}`,run:finished,bits};
}
