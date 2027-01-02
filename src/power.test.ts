import { describe, it, expect } from 'vitest';
import { calculate, configuredEntities, flow, watts, type Hass, type CardConfig } from './power';
function hass(values: Record<string, number | string | [number,string]>): Hass {
  return {states:Object.fromEntries(Object.entries(values).map(([key,value]) => [key,{state:String(Array.isArray(value) ? value[0] : value),attributes:{unit_of_measurement:Array.isArray(value) ? value[1] : 'W'}}]))};
}
const config: CardConfig = {type:'custom:energy-flow-card',solar_entity:'solar',grid:{import_entity:'import',export_entity:'export'},battery:{import_entity:'discharge',export_entity:'charge'},consumers:[{entity:'oven'},{entity:'car'}]};
describe('live power balance', () => {
  it('subtracts export and battery charging from home consumption', () => {
    const result = calculate(hass({solar:5000,import:0,export:1000,discharge:0,charge:1500,oven:500,car:1000}),config);
    expect(result.home).toBe(2500);
    expect(result.other).toBe(1000);
    expect(result.sources.map(s=>s.power)).toEqual([2500,0,0]);
  });
  it('handles signed grid and battery sensors and inversion', () => {
    const h = hass({grid:-300,battery:200});
    expect(flow(h,{entity:'grid'})).toEqual({incoming:0,outgoing:300});
    expect(flow(h,{entity:'battery',invert:true})).toEqual({incoming:0,outgoing:200});
  });
  it('converts kW and rejects energy or unavailable sensors', () => {
    const h = hass({solar:[2.5,'kW'],bad:[3,'kWh'],offline:'unavailable',blank:''});
    expect(watts(h,'solar')).toBe(2500);
    for(const entity of ['bad','offline','blank','missing']) expect(watts(h,entity)).toBeNull();
  });
  it('does not show a false home total when a required sensor is unknown', () => {
    const result = calculate(hass({solar:'unavailable'}),{type:config.type,solar_entity:'solar'});
    expect(result.home).toBeNull();
    expect(result.other).toBeNull();
    expect(result.sources).toEqual([]);
  });
  it('allocates the home source mix proportionally and sums to the home total', () => {
    const result = calculate(hass({solar:2000,import:1000,export:0,discharge:1000,charge:0,oven:100,car:200}),config);
    expect(result.home).toBe(4000);
    expect(result.sources.map(s=>s.power)).toEqual([2000,1000,1000]);
  });
  it('flags consumer overlap instead of showing negative other consumption', () => {
    const result = calculate(hass({solar:100,import:0,export:0,discharge:0,charge:0,oven:200,car:300}),config);
    expect(result.other).toBe(0);
    expect(result.mismatch).toBe(true);
  });
  it('keeps consumer order unless sorting is enabled', () => {
    const h = hass({solar:1000,import:0,export:0,discharge:0,charge:0,oven:100,car:500});
    expect(calculate(h,config).consumers[0].entity).toBe('oven');
    expect(calculate(h,{...config,sort_by_power:true}).consumers[0].entity).toBe('car');
  });
  it.each(['unavailable','unknown','missing'])('treats a %s consumer as zero and keeps other consumption calculated', state => {
    const h = hass({solar:1000,car:200,...(state === 'missing' ? {} : {oven:state})});
    const result = calculate(h,{type:config.type,solar_entity:'solar',consumers:config.consumers,sort_by_power:true});
    expect(result.consumers.find(c => c.entity === 'oven')).toMatchObject({power:0,unavailable:true});
    expect(result.consumers[0].entity).toBe('car');
    expect(result.home).toBe(1000);
    expect(result.other).toBe(800);
    expect(result.mismatch).toBe(false);
  });
  it('supports absent sources and flags a negative power balance', () => {
    const result = calculate(hass({grid:-500}),{type:config.type,grid:{entity:'grid'}});
    expect(result.home).toBe(0);
    expect(result.mismatch).toBe(true);
  });
});
describe('several solar plants', () => {
  const at = (values: Record<string, string>, sun?: { state: string; elevation?: number }) => ({ states: {
    ...Object.fromEntries(Object.entries(values).map(([id, state]) => [id, { state, attributes: { unit_of_measurement: 'W' } }])),
    ...(sun ? { 'sun.sun': { state: sun.state, attributes: { elevation: sun.elevation } } } : {}),
  } }) as Hass;
  const config: CardConfig = { type: 'x', solar_entity: 'total', solar_sources: [{ entity: 'roof' }, { entity: 'b1' }, { entity: 'b1' }] };
  const day = { state: 'above_horizon', elevation: 40 };
  it('adds the plants up and ignores the total sensor and duplicates', () => {
    const reading = calculate(at({ total: '3400', roof: '3000', b1: '400' }, day), config);
    expect(reading).toMatchObject({ solar: 3400, home: 3400 });
    expect(reading.plants.map(p => p.power)).toEqual([3000, 400]);
    expect(configuredEntities(config)).not.toContain('total');
  });
  it('uses the total sensor while no plant is listed', () => {
    expect(calculate(at({ total: '3400' }, day), { ...config, solar_sources: [] })).toMatchObject({ solar: 3400, plants: [] });
  });
  it('treats a silent inverter as an outage by day and as off in the dark', () => {
    const values = { total: '3000', roof: '3000', b1: 'unavailable' };
    for (const sun of [day, undefined]) expect(calculate(at(values, sun), config)).toMatchObject({ solar: null, home: null });
    for (const sun of [{ state: 'below_horizon', elevation: -5 }, { state: 'above_horizon', elevation: 4 }]) expect(calculate(at(values, sun), config)).toMatchObject({ solar: 3000, home: 3000 });
  });
  it('never lets standby consumption of one plant reduce the others', () => {
    expect(calculate(at({ roof: '500', b1: '-3' }, day), config).solar).toBe(500);
  });
});
describe('a separate meter', () => {
  const values = { solar: 3000, import: 0, export: 1000, discharge: 0, charge: 500, oven: 200, car: 0, pump: 1800 };
  const separate: CardConfig = { ...config, separate_meter: { entity: 'pump', energy: 'kwh' } };
  it('is read but never changes the balance of the home', () => {
    const { meter, ...rest } = calculate(hass(values), separate);
    const { meter: none, ...without } = calculate(hass(values), config);
    expect(meter).toEqual({ entity: 'pump', energy: 'kwh', power: 1800 });
    expect(none).toBeUndefined(); expect(rest).toEqual(without);
    expect(configuredEntities(separate)).toContain('pump');
  });
  it('can fail without hiding the home total', () => {
    const reading = calculate(hass({ ...values, pump: 'unavailable' }), separate);
    expect(reading.meter!.power).toBeNull(); expect(reading.home).toBe(1500);
  });
});
