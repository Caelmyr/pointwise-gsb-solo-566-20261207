// Concrete tape builders used by the room and the tests. Bell letter ->
// amplitude is the same physical convention as the original room's note WAV
// (A=1000 ... E=5000); every bell keeps its full 160-sample +/- shape.
import {BLOCK,HALF} from './pcm.mjs';

export const letterAmp=letter=>1000*(letter.charCodeAt(0)-64);

export function tapeFromLetters(word){
  if(!/^[A-E]+$/.test(word))throw Error('Bells are named A through E.');
  const out=new Int16Array(word.length*BLOCK);
  for(let b=0;b<word.length;b++){
    const amp=letterAmp(word[b]);
    for(let j=0;j<BLOCK;j++)out[b*BLOCK+j]=j<HALF?amp:-amp;
  }
  return out;
}

export function swapPositions(word,a,b){
  const arr=word.split('');
  if(a<0||b<0||a>=arr.length||b>=arr.length)throw Error('Swap position out of range.');
  const held=arr[a];arr[a]=arr[b];arr[b]=held;
  return arr.join('');
}

function reorderPermutation(n,order){
  if(!Array.isArray(order)||order.length!==n||new Set(order).size!==n)throw Error('Bad permutation.');
  return order;
}
const swapPerm=(n,a,b)=>Array.from({length:n},(_,i)=>i===a?b:i===b?a:i);

// The prescribed eight-bell run:
// left reference  Brass  ABACABAD
// right reference Nickel AABCABAD with positions 5,6 swapped -> AABCAABD
// plus the two single-swap variants on each side (no double swap registered).
export function prescribedScenario(){
  const n=8;
  const leftWord='ABACABAD';
  const rightWord=swapPositions('AABCABAD',5,6); // AABCAABD
  const left=tapeFromLetters(leftWord),right=tapeFromLetters(rightWord);
  const perm12=swapPerm(n,1,2),perm56=swapPerm(n,5,6);
  return {
    n,
    leftWord,rightWord,
    tapes:{left,right},
    variants:[
      {side:'left',suffix:'12',perm:perm12,word:swapPositions(leftWord,1,2)},
      {side:'left',suffix:'56',perm:perm56,word:swapPositions(leftWord,5,6)},
      {side:'right',suffix:'12',perm:perm12,word:swapPositions(rightWord,1,2)},
      {side:'right',suffix:'56',perm:perm56,word:swapPositions(rightWord,5,6)},
    ],
    perms:{p12:perm12,p56:perm56},
  };
}

export function prescribedStarts(){
  // Sum of the two reference tapes at each bell's first sample.
  const l='ABACABAD',r='AABCAABD';
  return l.split('').map((ch,i)=>letterAmp(ch)+letterAmp(r[i]));
}

// A genuinely different scenario for cross-checking the machinery: different
// words, an aliased duplicate waveform, and amplitudes large enough to probe
// overflow rejection. Nothing here hard-codes the Brass/Nickel answers.
export function genericScenario(){
  const n=4;
  const leftWord='ABCD',rightWord='DCBA';
  const left=tapeFromLetters(leftWord),right=tapeFromLetters(rightWord);
  const perm=swapPerm(n,0,1);
  return {
    n,leftWord,rightWord,tapes:{left,right},
    leftReorder:{name:'left-swap01',perm},
    alias:{side:'left',name:'left-alias-copy',source:left},
    overflow:{left:tapeFromLetters('EEEE'),right:tapeFromLetters('EEEE')}, // 10000 per sample: valid
    overflowBad:{left:(()=>{const t=tapeFromLetters('EEEE');t[0]=30000;return t;})(),
                 right:(()=>{const t=tapeFromLetters('EEEE');t[0]=30000;return t;})()}, // 60000 > 32767
  };
}

export {reorderPermutation};
