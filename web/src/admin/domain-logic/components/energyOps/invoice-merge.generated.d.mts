export function mergeInvoicePdf(plan:unknown,read:(id:number)=>Promise<Uint8Array|ArrayBuffer>):Promise<Uint8Array>;
