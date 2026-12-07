// Headless DOM harness: enough of document/Audio/URL/Blob to drive ui.mjs
// through the real click/change handlers without a browser.
import {writeFileSync,rmSync,mkdirSync,readFileSync} from 'node:fs';
import {BLOCK,encodeWav} from './src/mix/pcm.mjs';
import {tapeFromLetters} from './src/mix/scenario.mjs';

rmSync('.dom',{recursive:true,force:true});mkdirSync('.dom');
class El{
  constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.value='';this.disabled=false;this.files=[];
    this.textContent='';this.dataset={};this.style={};this.options=[];this._selected=0;}
  append(...kids){for(const k of kids)this.children.push(k);
    for(const k of kids)if(k&&k.value!==undefined&&!(k instanceof El)){}return this;}
  replaceChildren(...kids){this.children=kids;
    this.options=kids.filter(k=>k&&k.value!==undefined).map(k=>({text:k.textContent,value:k.value}));
    if(this.options.length)this.value=this.options[0].value;}
  addEventListener(t,fn){(this.handlers[t]??=[]).push(fn);}
  dispatch(t,payload){for(const fn of this.handlers[t]||[])fn({target:this,currentTarget:this,...payload});}
  click(){this.dispatch('click');}
  set onchange(fn){this.handlers.change=[fn];}
  set onclick(fn){this.handlers.click=[fn];}
  get onchange(){return this.handlers.change?.[0];}
  get onclick(){return this.handlers.click?.[0];}
  set selectedIndex(i){this._selected=i;}
  get selectedIndex(){return this._selected;}
  addOption(text,value){const o={text,value};this.options.push(o);if(this.options.length===1)this.value=value;}
}
const elements={};
const ids=['mix-status','import-brass','import-nickel','build-first-mix','play-first-mix','download-first-mix',
  'first-mix-info','load-prescribed','add-left-wav','add-right-wav','candidate-list','select-left','select-right',
  'mix-desk','play-master','download-master','master-info','download-package','save-desk','open-desk',
  'open-package-file','joint-info','cap-windows','cap-bells','apply-caps','plan-info','lock-plan',
  'window-positions','open-window','save-session','open-session-file','window-info','monitor-mount',
  'monitor-side','monitor-witness','arrival-side','arrival-start','monitor-arrival','monitor-info',
  'monitor-verdict','download-signed','save-monitor-record'];
for(const id of ids)elements[id]=new El('*');
const dclHandlers=[];
globalThis.document={
  getElementById:id=>elements[id]||(elements[id]=new El('*')),
  createElement:t=>new El(t),addEventListener:(t,fn)=>{if(t==='DOMContentLoaded')dclHandlers.push(fn);},
};
const downloads=[];
function URLish(){return 'blob:x';}
URLish.createObjectURL=()=>'blob:x';URLish.revokeObjectURL=()=>{};
globalThis.URL=URLish;
globalThis.Blob=class{constructor(parts,opts){this.parts=parts;this.type=opts?.type;}};
globalThis.Audio=class{constructor(){this.paused=false;}play(){return Promise.resolve();}pause(){this.paused=true;}
  addEventListener(){}};
globalThis.prompt=(msg,def)=>def;
globalThis.document.createElement=t=>{const e=new El(t);if(t==='a'){e.click=()=>downloads.push(e.download);}return e;};

const file=(name,bytes)=>({name,arrayBuffer:()=>Promise.resolve(bytes.buffer??bytes),text:()=>Promise.resolve(new TextDecoder().decode(bytes)),value:''});

await import('./src/mix/ui.mjs');
for(const fn of dclHandlers)fn();
// fire DOMContentLoaded handlers
const D=id=>elements[id];
const checks=[];const ok=(n,c)=>{if(!c)throw Error('FAIL '+n);checks.push('ok - '+n);};
const wait=()=>new Promise(r=>setTimeout(r,10));

// 1. source WAVs
const brass=encodeWav(tapeFromLetters('ABACABAD'.repeat(1)+'ABACABADABACABAEABCBCD'.slice(8)));
const nickel=encodeWav(tapeFromLetters('AABCABAD'+'ABACABADABACABAEABCBCD'.slice(8)));
D('import-brass').files=[file('brass.wav',new Uint8Array(brass))];D('import-brass').dispatch('change');
D('import-nickel').files=[file('nickel.wav',new Uint8Array(nickel))];D('import-nickel').dispatch('change');
await wait();
D('build-first-mix').click();
ok('first mix built and subtraction verified',D('first-mix-info').textContent.includes('mix−left==right: true'));
ok('first mix shows +2000/-2000',D('first-mix-info').textContent.includes('= 2000')&&D('first-mix-info').textContent.includes('= -2000'));
D('download-first-mix').click();
ok('first-bell WAV download offered',downloads.includes('chime-first-bell-mix.wav'));

// 2. prescribed candidates + master
D('load-prescribed').click();
ok('three left/right candidates rendered',D('candidate-list').textContent.includes('left-56')&&D('candidate-list').textContent.includes('right-56'));
ok('selects populated',D('select-left').options.length===3&&D('select-right').options.length===3);
D('mix-desk').click();
ok('master starts shown',D('master-info').textContent.includes('2000,3000,3000,6000,2000,3000,3000,8000'));
ok('three joint pairs rendered',D('joint-info').textContent.includes('3 named joint pair(s)'));
D('download-master').click();D('download-package').click();D('save-desk').click();
ok('master/package/desk downloads',downloads.includes('chime-master-mix.wav')&&downloads.includes('chime-receiver-package.json')&&downloads.includes('chime-mix-desk.json'));

// 3. planner + windows
ok('default pareto plan rendered',D('plan-info').textContent.includes('[adopted]'));
D('lock-plan').click();
D('window-positions').value='2';D('open-window').click();
ok('after bell2 two pairs remain',D('window-info').textContent.includes('2 compatible pair(s)'));
D('window-positions').value='5';D('open-window').click();
ok('after bell5 one pair remains',D('window-info').textContent.includes('1 compatible pair(s)')&&D('window-info').textContent.includes('left-ref + right-ref'));
D('save-session').click();
ok('session download',downloads.includes('chime-window-session.json'));
// tighten caps to 1 window 3 bells -> no guarantee
D('cap-windows').value='1';D('cap-bells').value='3';D('apply-caps').click();
ok('no-solution groups rendered',D('plan-info').textContent.includes('No plan guarantees'));

// 4. monitor
D('monitor-mount').click();
ok('monitor mounted with 3 compatible pairs',D('monitor-info').textContent.includes('3 compatible pair(s)'));
// feed the same two real left fragments, then it must converge to one pair
D('arrival-side').value='left';D('arrival-start').value='2';
D('monitor-arrival').files=[file('f2.wav',new Uint8Array(encodeWav(tapeFromLetters('ABACABAD').slice(2*BLOCK,3*BLOCK))))];
D('monitor-arrival').dispatch('change');await wait();
D('arrival-start').value='5';
D('monitor-arrival').files=[file('f5.wav',new Uint8Array(encodeWav(tapeFromLetters('ABACABAD').slice(5*BLOCK,6*BLOCK))))];
D('monitor-arrival').dispatch('change');await wait();
ok('monitor converges after real arrivals',D('monitor-info').textContent.includes('1 compatible pair(s)'));
// tampered witness
const tampered=new Int16Array(tapeFromLetters('ABACABAD'));tampered[2*BLOCK+100]=1000;
D('monitor-side').value='left';
D('monitor-witness').files=[file('tampered.wav',new Uint8Array(encodeWav(tampered)))];
D('monitor-witness').dispatch('change');await wait();
ok('monitor reject located',D('monitor-verdict').textContent.includes('REJECT')&&D('monitor-verdict').textContent.includes('bell 2'));
D('save-monitor-record').click();
ok('monitor record download',downloads.includes('chime-monitor-record.json'));

console.log(checks.join('\n'));
console.log(`\nDOM HARNESS OK: ${checks.length} UI checks`);
