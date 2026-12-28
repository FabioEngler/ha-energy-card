import { describe, expect, it } from 'vitest';
import { localizer } from './i18n';
const l=(language?:string,number_format?:string)=>localizer({states:{},locale:{language,number_format}});
describe('localization',()=>{
  it.each([
    ['de','language','1.234,5'],['de','comma_decimal','1,234.5'],['en','decimal_comma','1.234,5'],['en','none','1234.5'],
  ])('formats numbers for %s with %s',(language,format,expected)=>expect(l(language,format).number(1234.5,1)).toBe(expected));
  // The apostrophe depends on the ICU version.
  it('supports the Swiss format',()=>expect(l('de','quote_decimal').number(1234.5,1)).toMatch(/^1['’]234\.5$/));
  it('uses regional variants, falls back to English, and survives an invalid language',()=>{
    expect(l('de-AT').text('home')).toBe('Haus');
    expect(l('nl').text('home')).toBe('Home');
    expect(l('not a locale').number(1.5,1)).toBe('1.5');
    expect(localizer().text('home')).toBe('Home');
    expect(localizer({states:{},language:'de'}).text('home')).toBe('Haus');
  });
  it('fills placeholders, plurals, and percentages',()=>{
    expect(l('de').count('device',1)).toBe('1 Gerät');expect(l('de').count('device',0)).toBe('0 Geräte');
    expect(l('en').text('ed_color_hex',{name:'Solar'})).toBe('Solar hex');
    expect(l('en').number(-.3)).toBe('0');expect(l('en').number(-.6)).toBe('-1');
    expect(l('de').percent(12.4)).toBe('12\u00a0%');expect(l('en').percent('<1')).toBe('<1%');
  });
});
