import {Link,useLocation} from 'react-router-dom';
import {previewDesign} from '../lib/previewUX';

export function usePreviewUX(){
  return previewDesign(import.meta.env.VITE_SUPABASE_URL || '',useLocation().search);
}

export function ClassicLink(){
  const {pathname,search}=useLocation();
  const params=new URLSearchParams(search);
  params.set('ui','classic');
  return <div className="mt-5 text-center"><a className="text-xs underline text-gray-500 dark:text-slate-400" href={pathname+'?'+params}>Gunakan tampilan lama</a></div>;
}

export function AttendanceNav(){
  const {pathname}=useLocation();
  const links=[['Tugas','/scan-qr'],['Latihan','/scan-latihan'],['Acara','/presensi'],['PIC & riwayat','/scan-records']];
  const active=({'/scan':'/scan-qr','/absensi':'/presensi','/riwayat-scan':'/scan-records'} as Record<string,string>)[pathname] || pathname;
  return <nav aria-label="Pilihan presensi" className="grid grid-cols-[1fr_1fr_1fr_1.5fr] mb-4 bg-gray-100 dark:bg-slate-800 rounded-2xl p-1">
    {links.map(([title,url])=><Link key={url} to={url} aria-current={url===active?'page':undefined}
      className={'grid place-items-center text-center text-xs sm:text-sm font-semibold min-h-11 rounded-xl '+(url===active?'bg-brand-800 text-white shadow-sm':'text-slate-600 dark:text-slate-200 hover:bg-black/5')}>{title}</Link>)}
  </nav>;
}
