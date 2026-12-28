import { describe, expect, it } from 'vitest';
import { BatteryPowerAverage, batteryRemaining, formatDuration } from './battery-time';
describe('battery time estimate',()=>{
  it('counts up to full and down to the reserve',()=>{
    expect(batteryRemaining(-2000,50,10)).toEqual({charging:true,hours:2.5});
    expect(batteryRemaining(1000,50,10)).toEqual({charging:false,hours:5});
    expect(batteryRemaining(1000,50,10,10)).toEqual({charging:false,hours:4});
  });
  it.each([[null,50,10,0],[500,null,10,0],[500,50,undefined,0],[10,50,10,0],[-500,100,10,0],[500,10,10,10],[500,5,10,10],[25,100,10,0]] as const)
  ('gives no estimate for %s W, %s %%, %s kWh, reserve %s',(net,soc,capacity,reserve)=>expect(batteryRemaining(net,soc,capacity,reserve)).toBeNull());
  it('formats without false precision',()=>{
    expect([.01,.5,1,1.33,2.99].map(formatDuration)).toEqual(['5 min','30 min','1 h','1 h 20 min','3 h']);
  });
  it('dampens spikes but follows reversals at once',()=>{
    const average=new BatteryPowerAverage();
    expect(average.update(1000,0)).toBe(1000);
    expect(average.update(3000,5000)).toBeLessThan(1100);
    expect(average.update(3000,1_200_000)).toBeCloseTo(3000,0);
    expect(average.update(-500,1_201_000)).toBe(-500);
    expect(average.update(0,1_202_000)).toBeNull();
    expect(average.update(800,1_203_000)).toBe(800);
  });
});
