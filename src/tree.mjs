import {letters} from './stock.mjs';

export function canonical(lengths){
  if(!Array.isArray(lengths)||lengths.length!==letters.length||lengths.some(x=>!Number.isInteger(x)||x<1||x>4)) throw Error('Five leaf lengths from 1 to 4 are required.');
  const sizes=lengths.reduce((n,size)=>n+2**(4-size),0);
  if(sizes!==16) throw Error('Use all sixteen terminal positions without overlap.');
  const leaves=Array.from(letters,(letter,idx)=>({letter,length:lengths[idx]})).sort((a,b)=>a.length-b.length||a.letter.localeCompare(b.letter));
  const codebook={};
  let code=0, previous=leaves[0].length;
  for(const leaf of leaves){
    code <<= leaf.length-previous;
    codebook[leaf.letter]=code.toString(2).padStart(leaf.length,'0');
    code++;previous=leaf.length;
  }
  return codebook;
}

export function physicalBook(lengths){
  const book=canonical(lengths);
  if(book.A!=='00') throw Error('The installed A leaf is physically 00.');
  return book;
}

export function freshDecoder(){return {prefix:'',decoded:[],next:0,missing:null};}

export function consume(book,state,measured){
  const at=state.next;
  if(state.missing!==null) return state;
  if(measured===null) return {...state,missing:at};
  if(!Number.isInteger(measured)||measured===0) throw Error('A real signed bit is required.');
  const prefix=state.prefix+(measured>0?'1':'0');
  const note=Object.keys(book).find(key=>book[key]===prefix);
  if(note) return {prefix:'',decoded:[...state.decoded,{letter:note,ends:at}],next:at+1,missing:null};
  if(!Object.values(book).some(code=>code.startsWith(prefix))) throw Error('The real signal left the prefix tree.');
  return {...state,prefix,next:at+1};
}
