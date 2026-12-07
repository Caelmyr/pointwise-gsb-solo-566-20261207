import {heads,histogram,letters,notes,rolls} from './stock.mjs';
import {anchor,begin,hear,install,seal,transmit} from './reel.mjs';
import {mount,scan,verdict} from './receive.mjs';
import {bitWave,noteWave,open,receivingCsv,save,sourceCsv} from './export.mjs';
import {emitted,heardsheet,score} from './measure.mjs';

const $=id=>document.getElementById(id);
let run=begin('Brass'),source=null,receipt=null,player=null;
const label=x=>$('status').textContent=x;

function apply(fn){
  try{label(fn()??'');render();}
  catch(error){label(error.message);}
}

function download(filename,bytes,mime){
  const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1200);
}

function controls(id,key,names,change){
  for(const name of names){
    const button=document.createElement('button');button.dataset[key]=name;button.textContent=name;
    button.onclick=()=>apply(()=>change(name));$(id).append(button);
  }
}

function chart(){
  const counts=histogram(run.heard),ctx=$('hist').getContext('2d');
  ctx.fillStyle='#f7ebda';ctx.fillRect(0,0,300,105);
  ctx.fillStyle='#482d44';ctx.font='12px sans-serif';ctx.fillText('Recorded note counts',10,17);
  for(const [index,note] of Array.from(letters).entries()){
    const x=13+index*57;const height=counts[note]*4;
    ctx.fillStyle='#835c82';ctx.fillRect(x,82-height,27,height);
    ctx.fillStyle='#482d44';ctx.fillText(`${note}: ${counts[note]}`,x,97);
  }
}

function render(){
  $('identity').textContent=`${run.roll} · ${run.lot} · ${run.heard.length} of ${notes(run.roll).length} notes read`;
  const recorded=run.heard.map(r=>r.letter).join('');
  $('heard').textContent=recorded;
  $('hear').disabled=recorded.length>=notes(run.roll).length;
  $('anchor').disabled=!!run.anchor||!$('hear').disabled;
  $('play').disabled=!recorded.length;
  $('original-wave').disabled=!recorded.length;
  $('metrics').textContent=run.plate?`${score(run.heard,run.plate.lengths).bits} bits · E ${run.plate.book.E.length} bits` : run.anchor?'A physically locked to 00':'A not yet locked';
  $('install').disabled=!run.anchor||!!run.plate;
  $('send').disabled=!run.plate||run.sent.length>=run.heard.length;
  $('seal').disabled=!!source||!run.sent.length||run.sent.length!==run.heard.length;
  $('source-csv').disabled=!recorded.length;
  $('sent').textContent=emitted(run);
  $('bit-wave').disabled=!run.sent.length;
  $('decision').textContent=receipt?verdict(source,receipt):'No receiving head';
  const lastPulse=receipt?.takes.flat().at(-1);
  const tickStatus=lastPulse?` · last local tick ${lastPulse.tick??'unread'}`:'';
  $('reading').textContent=receipt?`${receipt.station} · ${receipt.source} · ${receipt.takes.length} windows · open prefix ${receipt.decoder.prefix||'—'}${tickStatus}`:'';
  $('local-notes').textContent=receipt?heardsheet(receipt):'';
  $('probe').disabled=!receipt||receipt.takes.length>=2;
  $('local').disabled=!receipt?.takes.length;
  for(const b of $('reels').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.reel===run.roll));
  for(const b of $('desks').querySelectorAll('button')){
    b.disabled=!source;
    b.setAttribute('aria-pressed',String(b.dataset.desk===receipt?.station));
  }
  for(const [i,letter] of Array.from(letters).entries()){
    const input=$('len-'+letter);input.disabled=!!run.plate;
    if(run.plate)input.value=run.plate.lengths[i];
  }
  $('codes').replaceChildren(...Array.from(letters,letter=>{
    const tr=document.createElement('tr');
    for(const value of [letter,run.plate?.book[letter].length??'—',run.plate?.book[letter]??(letter==='A'&&run.anchor?'00':'—')]){
      const td=document.createElement('td');td.textContent=value;tr.append(td);
    }
    return tr;
  }));
  chart();
}

controls('reels','reel',Object.keys(rolls),roll=>{run=begin(roll);source=null;receipt=null;});
controls('desks','desk',Object.keys(heads),desk=>{receipt=mount(source,desk);});
for(const [i,letter] of Array.from(letters).entries()){
  const group=document.createElement('label'), input=document.createElement('input');
  input.type='number';input.min=1;input.max=4;input.value=[2,2,3,3,2][i];input.id='len-'+letter;
  group.append(letter,input);$('lengths').append(group);
}
$('hear').onclick=()=>apply(()=>{run=hear(run);});
$('anchor').onclick=()=>apply(()=>{run=anchor(run);});
$('install').onclick=()=>apply(()=>{run=install(run,Array.from(letters,l=>$('len-'+l).valueAsNumber));});
$('send').onclick=()=>apply(()=>{run=transmit(run);});
$('seal').onclick=()=>apply(()=>{source=seal(run);return 'Actual transmission sealed.';});
$('probe').onclick=()=>apply(()=>{receipt=scan(source,receipt);});
$('source-csv').onclick=()=>download('chime-source.csv',sourceCsv(run),'text/csv');
$('local').onclick=()=>download('chime-receiver.csv',receivingCsv(source,receipt),'text/csv');
$('save').onclick=()=>download('chime-reel.json',save(run,source,receipt),'application/json');
$('bit-wave').onclick=()=>download('chime-transmission.wav',bitWave(emitted(run)),'audio/wav');
$('original-wave').onclick=()=>download('chime-original.wav',noteWave(run.heard),'audio/wav');
$('old').onclick=()=>$('hist').toBlob(b=>download('chime-old-count.png',b,'image/png'));
$('play').onclick=async()=>{
  if(player)player.pause();
  const url=URL.createObjectURL(new Blob([noteWave(run.heard)],{type:'audio/wav'}));
  player=new Audio(url);player.addEventListener('ended',()=>URL.revokeObjectURL(url),{once:true});
  try{await player.play();label('Playing measured notes.');}catch(error){URL.revokeObjectURL(url);label(error.message);}
};
$('open').onchange=async e=>{
  const file=e.currentTarget.files[0];e.currentTarget.value='';if(!file)return;
  if(file.name.toLowerCase().endsWith('.png')){label('Old count pending; it does not give note order.');return;}
  try{const parsed=open(await file.text());apply(()=>{({run,source,receipt}=parsed);return 'Physical reel and meter records replayed.';});}
  catch(error){label(error.message);}
};
render();
