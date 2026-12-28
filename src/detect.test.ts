import { describe, expect, it } from 'vitest';
import { detectSensors, fromEnergyDashboard, fromNames, mergeSuggestion, type EnergyPreferences } from './detect';
import type { Hass } from './power';
const state=(unit:string,device_class='power',friendly_name?:string)=>({state:'1',attributes:{unit_of_measurement:unit,device_class,friendly_name}});
const hassWith=(ids:string[],extra:Hass['states']={}):Hass=>({states:{...Object.fromEntries(ids.map(id=>[id,state('W')])),...extra}});

describe('energy dashboard sensors',()=>{
  const hass=hassWith(['sensor.pv','sensor.net','sensor.bat','sensor.from','sensor.to','sensor.raw','sensor.pump','sensor.car','sensor.plug'],{'sensor.soc':state('%','battery'),'sensor.kwh':state('kWh','energy')});
  it('reads the current format, including two-sensor and inverted setups',()=>{
    expect(fromEnergyDashboard(hass,{
      energy_sources:[
        {type:'solar',stat_rate:'sensor.pv'},
        {type:'grid',stat_rate:'sensor.net',power_config:{stat_rate_from:'sensor.from',stat_rate_to:'sensor.to'}},
        {type:'battery',stat_rate:'sensor.bat',power_config:{stat_rate_inverted:'sensor.raw'},stat_soc:'sensor.soc'},
        {type:'gas',stat_rate:'sensor.plug'},
      ],
      device_consumption:[{stat_rate:'sensor.pump',name:'Pump'},{stat_rate:'sensor.plug',included_in_stat:'sensor.pump'},{stat_rate:'sensor.car'},{stat_rate:'sensor.kwh'},{}],
    })).toEqual({ambiguous:[],config:{
      solar_entity:'sensor.pv',grid:{import_entity:'sensor.from',export_entity:'sensor.to'},battery:{entity:'sensor.raw',invert:true},battery_soc_entity:'sensor.soc',
      consumers:[{entity:'sensor.pump',name:'Pump'},{entity:'sensor.car'}],
    }});
  });
  it('reads the older nested grid power list',()=>{
    expect(fromEnergyDashboard(hass,{energy_sources:[{type:'grid',power:[{stat_rate:'sensor.net'}]}]}).config).toEqual({grid:{entity:'sensor.net'}});
    expect(fromEnergyDashboard(hass,{energy_sources:[{type:'grid',power:[]}]}).config).toEqual({});
  });
  it('reads the newer resource based format',()=>{
    const prefs:EnergyPreferences={
      sources:[{resource:'electricity',type:'production',stat_rate:'sensor.pv'},{resource:'electricity',type:'meter',stat_rate:'sensor.net'},{resource:'water',type:'meter',stat_rate:'sensor.plug'},{resource:'electricity',type:'storage',stat_rate:'sensor.bat',rate_config:{stat_rate:'sensor.bat'}},{resource:'electricity',type:'home',stat_rate:'sensor.car'}],
      devices:[{resource:'electricity',stat_rate:'sensor.pump'},{resource:'water',stat_rate:'sensor.plug'}],
    };
    expect(fromEnergyDashboard(hass,prefs)).toEqual({ambiguous:[],config:{solar_entity:'sensor.pv',grid:{entity:'sensor.net'},battery:{entity:'sensor.bat'},consumers:[{entity:'sensor.pump'}]}});
  });
  it('reports several sources of one kind instead of showing only part of the power',async()=>{
    const prefs={energy_sources:[{type:'solar',stat_rate:'sensor.pv'},{type:'solar',stat_rate:'sensor.raw'}]};
    const callWS=(async()=>prefs) as unknown as Hass['callWS'];
    const found=await detectSensors({states:{...hass.states,'sensor.solar_total':state('W')},callWS});
    expect(found.ambiguous).toEqual(['solar']);expect(found.config).not.toHaveProperty('solar_entity');
    expect(mergeSuggestion({type:'x',solar_entity:'mine'},found).ambiguous).toEqual([]);
  });
});
describe('sensor names',()=>{
  it('finds uniquely named sensors in English and German',()=>{
    expect(fromNames(hassWith(['sensor.solar_power','sensor.grid_import_power','sensor.grid_export_power','sensor.home_battery_discharge_power','sensor.home_battery_charge_power'],{'sensor.home_battery_soc':state('%','battery')}))).toEqual({
      solar_entity:'sensor.solar_power',grid:{import_entity:'sensor.grid_import_power',export_entity:'sensor.grid_export_power'},
      battery:{import_entity:'sensor.home_battery_discharge_power',export_entity:'sensor.home_battery_charge_power'},battery_soc_entity:'sensor.home_battery_soc'});
    expect(fromNames(hassWith([],{'sensor.a':state('W','power','PV Leistung'),'sensor.b':state('W','power','Netzbezug'),'sensor.c':state('W','power','Netzeinspeisung'),'sensor.d':state('W','power','Speicher Entladeleistung'),'sensor.e':state('W','power','Speicher Ladeleistung')}))).toEqual({
      solar_entity:'sensor.a',grid:{import_entity:'sensor.b',export_entity:'sensor.c'},battery:{import_entity:'sensor.d',export_entity:'sensor.e'}});
    expect(fromNames(hassWith(['sensor.grid_power','sensor.battery_power']))).toEqual({grid:{entity:'sensor.grid_power'},battery:{entity:'sensor.battery_power'}});
  });
  it('leaves fields empty when names are ambiguous, one-sided, or unrelated',()=>{
    expect(fromNames(hassWith(['sensor.solar_1','sensor.solar_2','sensor.grid_import_power','sensor.pixel_8_battery_power','sensor.pv_forecast','sensor.powerwall_charging'],{'sensor.solar_energy':state('kWh','energy'),'sensor.phone_battery':state('%','battery')}))).toEqual({});
  });
  it('still searches by name when the energy dashboard is not set up',async()=>{
    const found=await detectSensors({...hassWith(['sensor.solar_power']),callWS:async()=>{throw new Error('No prefs');}});
    expect(found).toEqual({config:{solar_entity:'sensor.solar_power'},ambiguous:[]});
  });
});
