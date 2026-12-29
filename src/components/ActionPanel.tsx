import {useEffect, useId, useRef, type ReactNode} from 'react';
import {X} from 'lucide-react';

export function ActionPanel({title,children,close}:{title:string;children:ReactNode;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  const id=useId();
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} aria-labelledby={id} onCancel={close}
    className="m-auto w-[calc(100%-2rem)] max-w-md max-h-[85dvh] rounded-2xl shadow-xl bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 backdrop:bg-slate-950/60">
    <header className="sticky top-0 bg-inherit flex items-center justify-between gap-3 pl-5 pr-2 py-2 border-b border-slate-200 dark:border-slate-700">
      <h2 id={id} className="font-bold">{title}</h2>
      <button type="button" aria-label="Tutup" className="p-3 rounded-xl hover:bg-slate-500/10" onClick={close}><X size={18}/></button>
    </header>
    <div className="p-5 space-y-3">{children}</div>
  </dialog>;
}
