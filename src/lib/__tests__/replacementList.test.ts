import {expect,it} from 'vitest';
import {parseReplacements,consumeGroupNotice} from '../replacementList';

const start='2027-01-17T01:00:00Z';
const body='List\nMisa Minggu pagi jam 8\n1. Satrio (alasan)/Joshua\nsatrio/JOSHUA\nMisa Sabtu sore 17.30\nA/B';
it('isolates a service, drops reasons and deduplicates copied lines',()=>{
 const result=parseReplacements(body,start,['Satrio']);
 expect(result).toEqual([{from:'Satrio',to:'Joshua',check:'Cocokkan pengganti'}]);
 expect(parseReplacements(body,'2027-01-16T10:30:00Z',['A','A'])[0].check).toBe('Nama ambigu');
 expect(parseReplacements(body,start,[])[0].check).toBe('Nama tidak terjadwal');
 expect(parseReplacements('Misa Minggu jam 8\nA/B\nA/C',start,['A']).every(r=>r.check==='Usulan berbeda')).toBe(true);
 expect(parseReplacements('Misa Minggu jam 8\nA/B\nMisa lain\nA/C',start,['A'])).toHaveLength(1);
});
it('reads only new text notices for the configured group',()=>{
 const group='123@g.us';
 const messages=[{key:{remoteJid:group,id:'1'},message:{conversation:body}},{key:{remoteJid:'987@g.us',id:'2'},message:{conversation:body}}];
 const event={type:'notify',messages};
 expect(consumeGroupNotice(group,event,start,['Satrio'])).toHaveLength(1);
 expect(consumeGroupNotice(group,{...event,type:'append'},start,['Satrio'])).toHaveLength(0);
 expect(consumeGroupNotice('',event,start,[])).toHaveLength(0);
});
