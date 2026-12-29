const normalize=(s:string)=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('id');
const days=['minggu','senin','selasa','rabu','kamis','jumat','sabtu'];

export function parseReplacements(text:string,start:string,roster:string[]){
  const local=new Date(Date.parse(start)+7*3600000);
  const pairs=new Map<string,{from:string;to:string}>();
  let match=false;
  for(const raw of text.slice(0,16000).split(/\r?\n/)){
    const line=raw.replace(/[*_]/g,'').trim();
    if(/^mis{1,2}a\b/i.test(line)){
      const title=normalize(line).match(/^mis{1,2}a (minggu|senin|selasa|rabu|kamis|jumat|sabtu)(?: (pagi|siang|sore|malam))? (?:jam |pukul )?(\d{1,2})(?:[.:](\d{2}))?(?: wib)?[:.]?$/);
      let hour=Number(title?.[3]);
      if(title && ['sore','malam','siang'].includes(title[2]) && hour<12) hour+=12;
      match=!!title && title[1]===days[local.getUTCDay()] && hour===local.getUTCHours() && Number(title[4]||0)===local.getUTCMinutes();
      continue;
    }
    if(!match) continue;
    const names=line.replace(/^\d+[.)]\s*/,'').match(/^([\p{L} .'-]{1,64})(?:\([^()]{0,200}\))?\s*\/\s*([\p{L} .'-]{1,64})$/u);
    if(!names) continue;
    const from=names[1].trim(),to=names[2].trim();
    if(!from||!to||normalize(from)===normalize(to))continue;
    const key=normalize(from)+'/'+normalize(to);
    if(!pairs.has(key))pairs.set(key,{from,to});
  }
  const values=[...pairs.values()];
  return values.map(({from,to})=>{
    const count=roster.filter(n=>normalize(n)===normalize(from)).length;
    const conflict=values.some(p=>normalize(p.from)===normalize(from) && normalize(p.to)!==normalize(to));
    return {from,to,check:conflict?'Usulan berbeda':count>1?'Nama ambigu':count===0?'Nama tidak terjadwal':'Cocokkan pengganti'};
  });
}

// Narrow input from messages.upsert. No socket, credentials, send action or storage.
type Notice={type:string;messages:{key:{remoteJid?:string|null;fromMe?:boolean|null};message?:{
  conversation?:string|null;extendedTextMessage?:{text?:string|null}|null
}|null}[]};
export function consumeGroupNotice(group:string,event:Notice,start:string,roster:string[]){
  if(!/^\d+(?:-\d+)?@g\.us$/.test(group)||event.type!=='notify')return [];
  const lines=event.messages.filter(m=>m.key.remoteJid===group && !m.key.fromMe)
    .map(m=>m.message?.conversation || m.message?.extendedTextMessage?.text || '');
  return parseReplacements(lines.join('\nMisa\n'),start,roster);
}
