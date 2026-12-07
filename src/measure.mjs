import {letters,histogram} from './stock.mjs';
import {physicalBook} from './tree.mjs';

export function score(heard,lengths){
  const book=physicalBook(lengths);
  const frequency=histogram(heard);
  const bits=Array.from(letters,k=>frequency[k]*book[k].length).reduce((s,n)=>s+n,0);
  return {bits,alarm:book.E.length,frequency};
}

export function emitted(run){
  return run.sent.map(row=>row.code).join('');
}

export function heardsheet(receipt){
  return receipt.decoder.decoded.map(row=>row.letter).join('');
}
