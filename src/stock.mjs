export const letters='ABCDE';
export const rolls=Object.freeze({
  Brass:'ABACABADABACABADABACABAEABCBCD',
  Nickel:'AABCABADABACABADABACABAEABCBCD',
});
export const heads=Object.freeze({Clear:3600,Crossed:2900,Hood:2400,Late:3100});
const clocks=Object.freeze({Clear:[17,2],Crossed:[29,2],Hood:[41,2],Late:[53,3]});
export const join=8;

export function notes(roll){
  if(!Object.hasOwn(rolls,roll)) throw Error('Unknown reel.');
  return rolls[roll];
}

export function sourceNote(roll,index){
  const tape=notes(roll);
  if(!Number.isInteger(index)||index<0||index>=tape.length) throw Error('No physical note at this position.');
  return {index,letter:tape[index]};
}

export function histogram(heard){
  return Object.fromEntries(Array.from(letters,l=>[l,heard.filter(r=>r.letter===l).length]));
}

export function channel(station,position,bit){
  if(!Object.hasOwn(heads,station)||!Number.isInteger(position)||position<0||!['0','1'].includes(bit)) throw Error('Unknown channel reading.');
  if(station==='Hood'&&position>=join) return null;
  const flip=station==='Crossed'&&[32,56].includes(position);
  return (flip?-1:1)*(bit==='1'?1:-1)*heads[station];
}

export function readPulse(station,position,bit){
  const signal=channel(station,position,bit);
  const [start,pitch]=clocks[station];
  return {signal,tick:signal===null?null:start+pitch*position};
}
