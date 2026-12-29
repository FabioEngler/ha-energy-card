import { describe, expect, it } from 'vitest';
import { TopConsumers } from './top-consumers';

const devices=(values:Record<string,number|null>)=>Object.entries(values).map(([entity,power])=>({entity,power:power ?? 0,unavailable:power===null}));
const names=(top:TopConsumers,values:Record<string,number|null>)=>top.update(devices(values)).map(d=>d?.entity);
describe('top consumers',()=>{
  it('picks the two largest running devices',()=>{
    expect(names(new TopConsumers(),{a:100,b:900,c:500})).toEqual(['b','c']);
    expect(names(new TopConsumers(),{a:0,b:null,c:500})).toEqual(['c',undefined]);
    expect(names(new TopConsumers(),{})).toEqual([undefined,undefined]);
  });
  it('keeps places while loads are similar and replaces the smallest once another is clearly larger',()=>{
    const top=new TopConsumers();names(top,{a:900,b:500,c:490});
    expect(names(top,{a:480,b:500,c:495})).toEqual(['a','b']);
    expect(names(top,{a:480,b:700,c:600})).toEqual(['c','b']);
  });
  it('gives a free place to the next device without moving the other',()=>{
    const top=new TopConsumers();names(top,{a:900,b:500,c:100});
    expect(names(top,{a:0,b:500,c:100})).toEqual(['c','b']);
    expect(top.update(devices({a:0,b:510,c:0}))[1]).toMatchObject({entity:'b',power:510});
    top.reset();expect(names(top,{a:0,b:510,c:0})).toEqual(['b',undefined]);
  });
  it('never shows a sensor twice',()=>{
    const [a]=devices({a:500});expect(new TopConsumers().update([a,a]).map(d=>d?.entity)).toEqual(['a',undefined]);
  });
});
