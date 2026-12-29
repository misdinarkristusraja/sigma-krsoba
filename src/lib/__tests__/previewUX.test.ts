import {expect,it} from 'vitest';
import {previewDesign,singleCurrentSlot} from '../previewUX';
it('keeps the prototype confined to Preview and supports the old page',()=>{
 const url='https://joulumjfayvltaagjzeu.supabase.co';
 expect(previewDesign(url,'')).toBe(true);
 expect(previewDesign(url,'?ui=classic')).toBe(false);
 expect(previewDesign('https://other.supabase.co','')).toBe(false);
});
it('never picks a historical or ambiguous service',()=>{
 const a={starts_at:'2027-01-17T06:00:00+07:00'};
 const b={starts_at:'2027-01-17T08:00:00+07:00'};
 const slots=[a,b];
 const at=(h:string)=>Date.parse('2027-01-17T'+h+':00+07:00');
 expect(singleCurrentSlot(slots,at('06:00'))).toBe(a);
 expect(singleCurrentSlot(slots,at('07:30'))).toBeUndefined();
 expect(singleCurrentSlot(slots,at('11:01'))).toBeUndefined();
 expect(singleCurrentSlot(slots,at('10:00'))).toBe(b);
});
