// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { energyMeters, energyToday, EnergyStatistics, type Changes } from './energy';
import type { CardConfig, Hass } from './power';
const type='custom:energy-flow-card';
const full:CardConfig={type,solar_entity:'pv',grid:{entity:'net'},battery:{entity:'bat'},energy:{solar:'s',grid_import:['day','night'],grid_export:'e',battery_charge:'c',battery_discharge:'d'}};

describe('energy today',()=>{
  it('adds up meters and derives consumption, self-sufficiency, and self-consumption',()=>{
    const day=energyToday(full,{s:20,day:2,night:1,e:5,c:4,d:3});
    expect(day.values).toEqual({solar:20,grid_import:3,grid_export:5,battery_charge:4,battery_discharge:3});
    expect(day.home).toBe(17);expect(day.selfSufficiency).toBeCloseTo(14/17);expect(day.selfConsumption).toBe(.75);
    expect(day.missing).toEqual([]);
  });
  it('bounds the ratios when the grid charges the battery or nothing was produced',()=>{
    const day=energyToday(full,{s:0,day:10,night:0,e:0,c:8,d:0});
    expect(day).toMatchObject({home:2,selfSufficiency:0,selfConsumption:null});
    expect(energyToday(full,{s:0,day:0,night:0,e:0,c:0,d:0})).toMatchObject({home:0,selfSufficiency:null});
  });
  it('does not present partial sums as totals',()=>{
    for(const gap of [{},{night:undefined}]) {
      const day=energyToday(full,{s:20,day:2,...gap,e:5,c:4,d:3});
      expect(day.values.grid_import).toBeNull();expect(day).toMatchObject({home:null,selfSufficiency:null,selfConsumption:.75});
    }
  });
  it('names the meters that a complete total still needs',()=>{
    expect(energyToday({...full,energy:{solar:'s',grid_import:'day'}},{s:1,day:1})).toMatchObject({missing:['grid_export','battery_charge','battery_discharge'],home:null});
    // A consumption-only grid sensor cannot export anything.
    expect(energyToday({type,grid:{entity:'net'},energy:{grid_import:'day'}},{day:4})).toMatchObject({missing:[],home:4});
    expect(energyToday({type,solar_entity:'pv',grid:{import_entity:'net'},energy:{solar:'s',grid_import:'day'}},{s:1,day:1})).toMatchObject({missing:[],home:2,selfConsumption:null});
    // One direction alone proves the other exists.
    expect(energyToday({type,solar_entity:'pv',energy:{solar:'s',grid_export:'e',battery_charge:'c'}},{s:20,e:12,c:1})).toMatchObject({missing:['grid_import','battery_discharge'],home:null});
  });
});

describe('meters of several solar plants',()=>{
  const plants=[{entity:'roof',energy:'e1'},{entity:'b1',energy:'e2'}];
  const energy={grid_import:'in',grid_export:'out'};
  it('adds them up, unless a solar meter is configured or one plant has none',()=>{
    expect(energyToday({type,solar_sources:plants,energy},{e1:10,e2:2,in:1,out:4})).toMatchObject({values:{solar:12},home:9,missing:[]});
    expect(energyToday({type,solar_sources:plants,energy:{...energy,solar:'s'}},{s:20,e1:10,e2:2,in:1,out:4}).values.solar).toBe(20);
    expect(energyToday({type,solar_sources:[...plants,{entity:'b2'}],energy},{e1:10,e2:2,in:1,out:4})).toMatchObject({missing:['solar'],home:null});
  });
});

describe('the energy of a separate meter',()=>{
  const separate_meter={entity:'pump',energy:'night'};
  it('is taken out of the grid import it is often listed in',()=>{
    expect(energyToday({...full,separate_meter},{s:20,day:2,night:9,e:5,c:4,d:3})).toMatchObject({values:{grid_import:2},home:16});
    expect(energyToday({...full,energy:{...full.energy,grid_import:'night'},separate_meter},{})).toMatchObject({missing:['grid_import']});
    expect(energyMeters({...full,separate_meter:{entity:'pump',energy:'own'}})).toEqual(full.energy);
  });
});

describe('statistics loading',()=>{
  let hidden=false;
  beforeEach(()=>{vi.useFakeTimers({now:new Date('2026-06-01T10:02:00Z')});hidden=false;vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);});
  afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
  const setup=(answer:(id:string)=>unknown)=>{
    const seen:Changes[]=[];
    // "mean" has statistics without a running total, "none" has none at all.
    const callWS=vi.fn(async(message:{type:string;statistic_id:string;statistic_ids:string[]})=>message.type==='recorder/get_statistics_metadata'
      ? message.statistic_ids.filter(id=>id!=='none').map(id=>({statistic_id:id,has_sum:id!=='mean'})) : answer(message.statistic_id));
    const statistics=new EnergyStatistics(changes=>seen.push(changes));
    const hass={states:{},callWS} as unknown as Hass;
    return {seen,callWS,statistics,hass};
  };
  it('asks for the change since midnight in kWh and refreshes after each compilation',async()=>{
    const {seen,callWS,statistics,hass}=setup(id=>id==='none'?{}:{change:id==='a'?1.5:null});
    statistics.connect();statistics.sync(hass,['a','night','mean','none']);
    await vi.advanceTimersByTimeAsync(0);
    expect(callWS).toHaveBeenCalledWith({type:'recorder/statistic_during_period',statistic_id:'a',calendar:{period:'day'},types:['change'],units:{energy:'kWh'}});
    expect(seen).toEqual([{a:1.5,night:0,mean:undefined,none:undefined}]);
    statistics.sync({...hass},['a','night','mean','none']);expect(callWS).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(3*60_000+29_000);expect(callWS).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1000);expect(callWS).toHaveBeenCalledTimes(10);
    statistics.disconnect();await vi.advanceTimersByTimeAsync(3_600_000);
    expect(callWS).toHaveBeenCalledTimes(10);expect(vi.getTimerCount()).toBe(0);
  });
  it('rests while the page is hidden and catches up afterwards',async()=>{
    const {callWS,statistics,hass}=setup(()=>({change:1}));
    statistics.connect();statistics.sync(hass,['a']);await vi.advanceTimersByTimeAsync(0);
    hidden=true;await vi.advanceTimersByTimeAsync(3_600_000);expect(callWS).toHaveBeenCalledTimes(2);
    hidden=false;document.dispatchEvent(new Event('visibilitychange'));await vi.advanceTimersByTimeAsync(0);
    expect(callWS).toHaveBeenCalledTimes(4);statistics.disconnect();
  });
  it('retries after errors, reloads after a reconnect, and ignores outdated answers',async()=>{
    let fail=true;
    const {seen,callWS,statistics,hass}=setup(id=>{if(fail) throw new Error('offline');return {change:id==='a'?1:2};});
    statistics.connect();statistics.sync(hass,['a']);await vi.advanceTimersByTimeAsync(0);expect(seen).toEqual([]);
    fail=false;await vi.advanceTimersByTimeAsync(30_000);expect(seen).toEqual([{a:1}]);
    statistics.sync({...hass,connected:false},['a']);statistics.sync({...hass,connected:true},['a']);
    await vi.advanceTimersByTimeAsync(0);expect(callWS).toHaveBeenCalledTimes(6);
    statistics.sync(hass,['a','b']);statistics.sync(hass,['b']);await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toEqual({b:2});expect(seen).toHaveLength(3);statistics.disconnect();
  });
});
