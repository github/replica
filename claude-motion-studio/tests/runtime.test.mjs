import test from 'node:test';
import assert from 'node:assert/strict';
import {progress,observeReducedMotion,observeScrollProgress} from '../.claude/motion-library/runtime/motion.mjs';
test('normalized progress',()=>{assert.equal(progress(5,0,10),.5);assert.equal(progress(-5,0,10),0);assert.equal(progress(15,0,10),1);assert.equal(progress(5,1,1),0);assert.equal(progress(NaN,0,1),0);});
test('SSR safe reduced motion',()=>{let value;const cleanup=observeReducedMotion(v=>value=v,null);assert.equal(value,true);cleanup();});
test('preference update and teardown',()=>{let listener,removed,values=[];const m={matches:false,addEventListener:(n,f)=>listener=f,removeEventListener:(n,f)=>removed=f};const cleanup=observeReducedMotion(v=>values.push(v),{matchMedia:()=>m});m.matches=true;listener();cleanup();assert.deepEqual(values,[false,true]);assert.equal(removed,listener);});
test('scroll helper batches and cleans up',()=>{const handlers=new Map();let raf,cancelled;const w={innerHeight:100,addEventListener:(n,f)=>handlers.set(n,f),removeEventListener:n=>handlers.delete(n),requestAnimationFrame:f=>{raf=f;return 1},cancelAnimationFrame:id=>cancelled=id};let v;const off=observeScrollProgress({getBoundingClientRect:()=>({top:0,height:100})},x=>v=x,w);raf();assert.equal(v,.5);handlers.get('scroll')();off();assert.equal(cancelled,1);assert.equal(handlers.size,0);});
