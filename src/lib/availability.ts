import { jakartaDate } from './jakartaDate';

export function availabilityWindow(now = new Date()) {
  const [y,m,d] = jakartaDate(now).split('-').map(Number);
  return {
    open: d>=10 && d<=20,
    start: new Date(Date.UTC(y,m,1)).toISOString().slice(0,10),
    end: new Date(Date.UTC(y,m+1,0)).toISOString().slice(0,10),
  };
}
