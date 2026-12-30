// Write-ahead offline queue: every mutation is queued first, then replayed.
// In demo mode state persists in localStorage; in live mode queued ops replay to Supabase.
export interface QueuedOp{id:string;kind:string;payload:unknown;createdAt:string}
const KEY='smrp-verifysuite-queue';
export const listQueue=():QueuedOp[]=>{try{return JSON.parse(localStorage.getItem(KEY)||'[]');}catch{return[];}};
export function queueOp(kind:string,payload:unknown){const q=listQueue();q.push({id:Math.random().toString(36).slice(2),kind,payload,createdAt:new Date().toISOString()});localStorage.setItem(KEY,JSON.stringify(q));return q.length;}
export function clearQueue(){localStorage.removeItem(KEY);}
export async function prepareForOffline(state:unknown){localStorage.setItem('smrp-verifysuite-cache',JSON.stringify(state));const back=localStorage.getItem('smrp-verifysuite-cache');if(!back)throw new Error('Cache verification failed');return JSON.parse(back);}
export const compressImage=async(file:File):Promise<string>=>{try{const bmp=await createImageBitmap(file);const scale=Math.min(1,1400/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.round(bmp.width*scale);c.height=Math.round(bmp.height*scale);c.getContext('2d')!.drawImage(bmp,0,0,c.width,c.height);return c.toDataURL('image/jpeg',0.82);}catch{return await new Promise<string>((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(r.error);r.readAsDataURL(file);});}};
export function canShareFiles(file:File){const nav=navigator as Navigator&{canShare?:(d:ShareData)=>boolean};try{return typeof nav.share==='function'&&typeof nav.canShare==='function'&&nav.canShare({files:[file]});}catch{return false;}}
export async function shareFile(file:File,title:string,text:string):Promise<'shared'|'unsupported'>{if(!canShareFiles(file))return'unsupported';await navigator.share({files:[file],title,text});return'shared';}
export function downloadFile(file:File){const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);}
export function openFile(file:File){const url=URL.createObjectURL(file);window.open(url,'_blank');setTimeout(()=>URL.revokeObjectURL(url),60000);}
export const formatBytes=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB';
