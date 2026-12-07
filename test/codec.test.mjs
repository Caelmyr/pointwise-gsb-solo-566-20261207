import test from 'node:test';
import assert from 'node:assert/strict';
import {channel,heads,histogram,letters,notes,readPulse,sourceNote} from '../src/stock.mjs';
import {canonical,consume,freshDecoder,physicalBook} from '../src/tree.mjs';
import {anchor,begin,hear,install,replay,seal,transmit} from '../src/reel.mjs';
import {authenticate,mount,restoreReceipt,scan,verdict} from '../src/receive.mjs';
import {bitWave,noteWave,open,receivingCsv,save,sourceCsv} from '../src/export.mjs';
import {emitted,heardsheet,score} from '../src/measure.mjs';

const tight=[2,2,2,3,3],fast=[2,2,3,3,2],lot='chime-batch-test';
const recorded=(roll='Brass',stamp=lot)=>Array.from(notes(roll)).reduce(run=>hear(run),begin(roll,stamp));
const ready=(lengths=fast,roll='Brass',stamp=lot)=>install(anchor(recorded(roll,stamp)),lengths);
const sent=(run,n=run.heard.length)=>Array(n).fill(null).reduce(r=>transmit(r),run);
const readySeal=()=>seal(sent(ready()));
const received=(source,station)=>scan(source,scan(source,mount(source,station)));
const decode=(bits,book)=>Array.from(bits).reduce((st,b,i)=>consume(book,st,b==='?'?null:channel('Clear',i,b)),freshDecoder());

// Real source positions are independent of five frequency bars.
test('stock / different real note sequences have an equal old count',()=>{
  const a=recorded(), b=recorded('Nickel');
  assert.notEqual(notes('Brass'),notes('Nickel'));
  assert.deepEqual(histogram(a.heard),histogram(b.heard));
});
test('stock / all thirty original notes carry both position and identity',()=>{
  const actual=recorded().heard;assert.equal(actual.length,30);
  for(const [i,note] of actual.entries()) assert.deepEqual(note,sourceNote('Brass',i));
});
test('stock / original count matches the five distinct practice amplitudes',()=>assert.deepEqual(histogram(recorded().heard),{A:13,B:8,C:5,D:3,E:1}));
test('stock / each physical receiver has its own signed raw gain',()=>{
  assert.deepEqual(Object.keys(heads).map(x=>channel(x,0,'0')),[-3600,-2900,-2400,-3100]);
});
test('stock / real crossed pulses flip twice without masking',()=>{
  assert.deepEqual([channel('Crossed',31,'0'),channel('Crossed',32,'0'),channel('Crossed',56,'1'),channel('Crossed',57,'0')],[-2900,2900,-2900,-2900]);
});

// Canonical ordering and its real A leaf must both be enforced.
test('tree / fast plate installs A at its exact physical code',()=>assert.deepEqual(physicalBook(fast),{A:'00',B:'01',E:'10',C:'110',D:'111'}));
test('tree / older shallow layout commits an entirely different E',()=>assert.equal(physicalBook(tight).E,'111'));
test('tree / having the right A length does not guarantee a fixed A word',()=>{
  assert.equal(canonical([2,3,4,4,1]).A,'10');assert.throws(()=>physicalBook([2,3,4,4,1]),/physically 00/);
});
test('tree / overfull prefix tree is rejected',()=>assert.throws(()=>canonical([1,1,2,2,3]),/sixteen/));
test('tree / underfull prefix tree is rejected',()=>assert.throws(()=>canonical([3,3,3,3,3]),/sixteen/));
test('tree / actual first receiver window retains its unfinished word',()=>{
  const piece=readySeal();const state=decode(piece.bits.slice(0,8),piece.run.plate.book);
  assert.equal(state.prefix,'11');assert.equal(state.decoded.map(x=>x.letter).join(''),'ABA');
});

// Score tracks the full traffic and the single true alarm independently.
test('measure / most compact example uses sixty-four bits with a three-bit alarm',()=>{
  const m=score(recorded().heard,tight);assert.deepEqual([m.bits,m.alarm],[64,3]);
});
test('measure / faster alarm uses four additional actual bits',()=>{
  const m=score(recorded().heard,fast);assert.deepEqual([m.bits,m.alarm],[68,2]);
});
test('measure / original weights do not depend on upstream note ordering',()=>assert.deepEqual(score(recorded('Brass').heard,fast),score(recorded('Nickel').heard,fast)));
test('measure / no planned or installed bit counts as sent',()=>assert.equal(emitted(ready()),''));
test('measure / logged current bit count agrees with the next real position',()=>{
  const actual=sent(ready(),4);assert.equal(emitted(actual).length,actual.sent.at(-1).end);assert.equal(emitted(actual),'000100110');
});

// Only the real recorded and transmitted states form a seal.
test('reel / A cannot lock before the actual original is read',()=>assert.throws(()=>anchor(hear(begin('Brass',lot))),/whole actual reel/));
test('reel / changing a recorded note rejects the source log',()=>{
  const item=ready();item.heard[1]={index:1,letter:'A'};assert.throws(()=>replay(item),/were altered/);
});
test('reel / real code plate install never emits a sample',()=>assert.equal(ready().sent.length,0));
test('reel / partial transmitted take has no source seal',()=>assert.throws(()=>seal(sent(ready(),1)),/Every real note/));
test('reel / real resumed partial transfer keeps prior positions',()=>{
  const first=sent(ready(),4);const second=transmit(replay(first));assert.deepEqual(second.sent.slice(0,4),first.sent);assert.equal(second.sent[4].start,9);
});
test('reel / two same results in separate live batches do not have one identity',()=>assert.notEqual(readySeal().id,seal(sent(ready(fast,'Brass','another-chime-run'))).id));

// Local replay keeps signed samples and never reconstructs missing sites.
test('receive / the real second window closes the pending prefix',()=>{
  const src=readySeal();const first=scan(src,mount(src,'Clear'));const final=scan(src,first);
  assert.equal(first.decoder.prefix,'11');assert.equal(final.decoder.decoded[3].ends,8);assert.equal(verdict(src,final),'Accepted');
});
test('receive / valid equal-count tape with changed order is rejected',()=>{
  const src=readySeal();const bad=received(src,'Crossed');const decoded=heardsheet(bad);
  assert.equal(decoded.length,30);assert.notEqual(decoded,notes('Brass'));
  assert.deepEqual(histogram(Array.from(decoded,letter=>({letter}))),histogram(src.run.heard));assert.equal(verdict(src,bad),'Rejected');
});
test('receive / hood second read holds ABA and incomplete 11',()=>{
  const src=readySeal();const blocked=received(src,'Hood');assert.equal(blocked.decoder.missing,8);
  assert.equal(blocked.decoder.prefix,'11');assert.equal(heardsheet(blocked),'ABA');assert.equal(verdict(src,blocked),'Pending');
});
test('receive / swapping named reader rejects distinct raw first traces',()=>{
  const src=readySeal();const first=scan(src,mount(src,'Clear'));
  const modified={...first,station:'Crossed',takes:[first.takes[0].map(e=>({...e,head:'Crossed/1'}))]};
  assert.throws(()=>restoreReceipt(src,modified),/physical reader/);
});
test('receive / fake observed pulse cannot paper over a hood',()=>{
  const src=readySeal();const blocked=received(src,'Hood');blocked.takes[1][0].signal=-2400;
  assert.throws(()=>restoreReceipt(src,blocked),/physical reader/);
});
test('receive / tampered source bit fails despite the textual id',()=>{
  const src=readySeal();src.bits='1'+src.bits.slice(1);assert.throws(()=>authenticate(src),/original physical seal/);
});

// Outputs retain native timing and identifiers across narrow opens.
test('export / old count alone cannot be opened as a reel',()=>assert.throws(()=>open(JSON.stringify({counts:{A:13}})),/no real note positions/));
test('export / uncompleted source archive restores no imaginary code plate',()=>{
  const raw=anchor(recorded());assert.deepEqual(open(save(raw,null,null)),{run:raw,source:null,receipt:null});
});
test('export / real station half archive restores before the next measured bit',()=>{
  const src=readySeal();const first=scan(src,mount(src,'Clear'));
  const recalled=open(save(src.run,src,first));assert.deepEqual(recalled.receipt,first);assert.equal(recalled.receipt.decoder.next,8);
});
test('export / source CSV preserves actual half-open intervals of complete words',()=>{
  const lines=sourceCsv(sent(ready(),4)).split('\n');assert.match(lines[4],/,3,C,110,6,9$/);
  assert.match(lines[5],/,4,A,,,$/);
});
test('export / native WAV is one signed physical frame per transmitted bit',()=>{
  const data=new DataView(bitWave('01'));assert.equal(data.getUint32(24,true),8000);
  assert.equal(data.byteLength,684);assert.equal(data.getInt16(44,true),-4000);assert.equal(data.getInt16(44+160*2,true),4000);
});
test('export / actual notes WAV uses physical order and distinguishes same-frequency reels',()=>{
  const a=new DataView(noteWave(recorded().heard)),b=new DataView(noteWave(recorded('Nickel').heard));
  assert.equal(a.byteLength,b.byteLength);assert.equal(a.getInt16(364,true),2000);assert.equal(b.getInt16(364,true),1000);
});
test('export / empty covered raw signal stays blank in the site receipt',()=>{
  const source=readySeal();const lines=receivingCsv(source,received(source,'Hood')).split('\n');
  assert.match(lines[9],/,Hood\/2,8,,,11,,Pending$/);
});

test('stock / two live clock stamps distinguish clear and late',()=>{
  assert.deepEqual([readPulse('Clear',0,'0').tick,readPulse('Clear',8,'0').tick],[17,33]);
  assert.deepEqual([readPulse('Late',0,'0').tick,readPulse('Late',8,'0').tick],[53,77]);
  assert.equal(readPulse('Hood',8,'0').tick,null);
});
test('receive / late head keeps note order but changes physical alarm spacing',()=>{
  const src=readySeal();const clear=received(src,'Clear'),late=received(src,'Late');
  assert.equal(verdict(src,late),'Accepted');assert.equal(heardsheet(clear),heardsheet(late));
  const ticks=state=>state.takes.at(-1).filter(row=>[53,55].includes(row.index)).map(row=>row.tick);
  assert.deepEqual(ticks(clear),[123,127]);assert.deepEqual(ticks(late),[212,218]);
});
test('export / altered local timing cannot keep an otherwise valid capture',()=>{
  const src=readySeal(),first=scan(src,mount(src,'Late'));
  const recorded=JSON.parse(save(src.run,src,first));recorded.receipt.takes[0][3].tick-=1;
  assert.throws(()=>open(JSON.stringify(recorded)),/physical reader/);
});
