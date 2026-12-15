import https from 'node:https';
import {readFileSync as read} from 'node:fs';
import {Readable} from 'node:stream';

// 僅替換平台傳輸，不修改批次去重的原始 target 或 Outlook、EF 的登入。
export function serviceClient(file,role,base,org){
  const c=JSON.parse(read(file,'utf8').replace(/^\uFEFF/,''));
  const local=new URL(c.endpoint);
  if(c.role!==role||c.org!==org||c.target!==base||local.protocol!=='https:'||local.hostname!=='127.0.0.1'||
     local.origin!==c.endpoint||new URL(c.webOrigin).protocol!=='https:'||new URL(c.webOrigin).origin!==c.webOrigin)
    throw Error('service_target_mismatch');
  const options={ca:read(c.ca),cert:read(c.cert),key:read(c.key),minVersion:'TLSv1.2',rejectUnauthorized:true,agent:false};
  async function send(url,init={}){
    const u=new URL(url);
    if(u.origin!==base||!u.pathname.startsWith('/api/v1/orgs/'+org+'/energy/'))throw Error('service_request_out_of_scope');
    const input=new Request(url,init);
    input.headers.delete('cookie');input.headers.delete('authorization');
    const body=input.body?Buffer.from(await input.arrayBuffer()):undefined;
    if(body)input.headers.set('content-length',String(body.length));
    return new Promise((resolve,reject)=>{
      const req=https.request(local.origin+u.pathname+u.search,{...options,signal:init.signal,
        method:input.method,headers:Object.fromEntries(input.headers)},res=>{
          if(res.statusCode>=300&&res.statusCode<400){res.resume();reject(Error('service_redirect_denied'));return;}
          resolve(new Response(res.statusCode===204?null:Readable.toWeb(res),{status:res.statusCode,headers:res.headers}));
        });
      req.on('error',reject);req.end(body);
    });
  }
  return {send,webOrigin:c.webOrigin};
}
