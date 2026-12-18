import tls from 'node:tls';
import {once} from 'node:events';
import {isIP} from 'node:net';
import https from 'node:https';
import http from 'node:http';
import {createHmac, X509Certificate} from 'node:crypto';
import {readFileSync as read} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {entra,random} from './entra.mjs';

export function tlsFiles(c){
  const passphrase=c.passwordEnv?process.env[c.passwordEnv]:undefined;
  if(c.passwordEnv&&!passphrase)throw Error('missing_certificate_password');
  return {minVersion:'TLSv1.2',maxVersion:'TLSv1.3',passphrase,
    ...(c.pfx?{pfx:read(c.pfx)}:{cert:read(c.cert),key:read(c.key)})};
}
// 使用臨時 loopback socket 驗證實際憑證鏈、私鑰、有效期和主機名，不需先占用 443。
export async function checkCertificate(files,hostname){
  const server=tls.createServer(tlsFiles(files),socket=>socket.end());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    const socket=tls.connect({host:'127.0.0.1',port:server.address().port,minVersion:'TLSv1.2',
      checkServerIdentity:(_,cert)=>tls.checkServerIdentity(hostname,cert),
      servername:isIP(hostname)?undefined:hostname,rejectUnauthorized:true,
      ca:files.ca?read(files.ca):undefined});
    socket.setTimeout(5000,()=>socket.destroy(Error('certificate_timeout')));
    try{await once(socket,'secureConnect');}finally{socket.destroy();}
  }finally{server.close();}
}
const cookie=(key,value,seconds)=>'__Host-'+key+'='+value+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+seconds;
const getCookie=(r,key)=>r.headers.cookie?.split(/;\s*/).find(v=>v.startsWith('__Host-'+key+'='))?.split('=')[1];
const fail=(res,status)=>{if(res.headersSent)return res.destroy();res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify({code:'access_denied'}));};
const policies={
  intake:/^(GET (ingest-batches\/\d+|bills\/\d+(\/(easyflow-application|rent-payment))?|stations\/\d+\/rent-payment|archive\/(config|tasks|rent|invoices))|POST (ingest-batches(\/\d+\/(mail-source|attachments|recognize))?|archive\/(heartbeat|mail-audit|(rent|invoices)\/result)|archive\/tasks\/\d+\/(claim|report)))$/,
  ef:/^(GET ef-tasks|POST ef-tasks\/(claim|\d+(\/resolve)?))$/
};
export function gateway(config,transport){
  const {origin,org,upstream,services,users,key}=config;
  const external=new URL(origin);
  if(external.protocol!=='https:'||external.origin!==origin||!/^http:\/\/127\.0\.0\.1:\d+$/.test(upstream)||
     !/^[0-9a-f]{64}$/i.test(key)||![org,services.ef.id,services.intake.id,...Object.values(users)].every(x=>Number.isSafeInteger(x)&&x>0))
    throw Error('invalid_gateway_settings');
  const pins=new Map();
  for(const role of ['ef','intake']){
    const cert=new X509Certificate(read(services[role].cert));
    if(Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now())throw Error('service_certificate_expired_or_not_yet_valid');
    if(cert.ca || Object.values(users).includes(services[role].id))throw Error('invalid_service_actor');
    pins.set(cert.fingerprint256,role);
  }
  if(pins.size!==2||services.ef.id===services.intake.id)throw Error('duplicate_service');
  const oidc=entra(config,transport), sessions=new Map(), grants=new Map();
  const sweep=()=>{for(const m of [sessions,grants])for(const [k,v] of m)if(v.until<=Date.now())m.delete(k);};
  const timer=setInterval(sweep,60000);timer.unref();
  function proxy(req,res,id,grant){
    const timestamp=Math.floor(Date.now()/1000);
    const mac=createHmac('sha256',Buffer.from(key,'hex')).update([timestamp,id,req.method,req.url].join('\n')).digest('hex');
    const headers={'x-eo-proof':[timestamp,id,mac].join('.')};
    for(const h of ['content-type','content-length','accept','range','if-none-match','if-modified-since'])
      if(req.headers[h])headers[h]=req.headers[h];
    const target=new URL(upstream);
    const out=http.request({hostname:target.hostname,port:target.port,method:req.method,path:req.url,headers},r=>{
      r.on('error',()=>res.destroy());
      for(const h of ['content-type','content-length','content-disposition','content-range','etag','last-modified','accept-ranges'])
        if(r.headers[h])res.setHeader(h,r.headers[h]);
      res.statusCode=r.statusCode;
      if(!grant||r.statusCode!==200){r.pipe(res);return;}
      const parts=[];let size=0;
      r.on('data',b=>{size+=b.length;if(size>8*1024*1024)r.destroy(Error('oversized_claim'));else parts.push(b);});
      r.on('end',()=>{
        const data=Buffer.concat(parts);
        try{
          const response=JSON.parse(data),payload=response.task?.payload;
          const ids=grant==='intake' && req.url.split('?')[0].endsWith('/archive/invoices') ?
            response.jobs.filter(j=>j.plan?.state==='matched').flatMap(j=>j.plan.parts.filter(p=>j.attachments.some(a=>a.id===p.attachmentId&&a.hashAlgorithm==='sha256')).map(p=>p.attachmentId))
            : grant==='intake' && req.method==='GET'
            ? response.jobs.filter(j=>j.snapshot?.kind==='rent' && j.snapshot.rental?.application?.state==='dataConfirmed'
                && !j.snapshot.rental.application.stale && j.snapshot.rental.grossRent)
              .flatMap(j=>j.snapshot.attachments.map(a=>a.id))
            : grant==='ef'?payload?.attachments?.map(a=>a.id):[payload?.id];
          for(const n of ids??[])if(Number.isSafeInteger(n))grants.set(grant+'/'+n,{until:Date.now()+600000});
          res.end(data);
        }catch{res.destroy();}
      });
    });
    out.setTimeout(180000,()=>out.destroy(Error('timeout')));
    out.on('error',()=>fail(res,502));req.on('aborted',()=>out.destroy());req.pipe(out);
  }
  function base(req,res){
    res.setHeader('cache-control','no-store');
    res.setHeader('referrer-policy','no-referrer');
    res.setHeader('x-content-type-options','nosniff');
    res.setHeader('strict-transport-security','max-age=31536000');
    if(!req.url.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))throw Error('bad_request');
    return req.url.split('?')[0];
  }
  async function human(req,res){
    const path=base(req,res);
    if(req.headers.host!==external.host)return fail(res,400);
    const get=req.method==='GET';
    if(!get&&req.method!=='HEAD'&&req.headers.origin!==origin)return fail(res,403);
    if(get&&path==='/auth/mode'){res.setHeader('content-type','application/json');return res.end('{"mode":"entra"}');}
    if(get&&path==='/auth/entra/login'){
      const {url,binding}=oidc.start(new URL(req.url,origin).searchParams.get('review'));
      res.writeHead(302,{location:url,'set-cookie':cookie('flow',binding,300)});return res.end();
    }
    if(get&&path==='/auth/entra/callback'){
      const identity=await oidc.finish(new URL(req.url,origin).searchParams,getCookie(req,'flow'));
      const sid=random();sessions.delete(getCookie(req,'eo'));sessions.set(sid,identity);
      res.writeHead(303,{location:identity.returnTo,'set-cookie':[cookie('flow','',0),cookie('eo',sid,Math.floor((identity.until-Date.now())/1000))]});
      return res.end();
    }
    const sid=getCookie(req,'eo'),actor=sessions.get(sid);
    if(req.method==='POST'&&path==='/api/v1/auth/logout'){
      sessions.delete(sid);res.setHeader('set-cookie',cookie('eo','',0));
      res.setHeader('content-type','application/json');return res.end('{"ok":true}');
    }
    if(path==='/api/v1/auth/login'||path==='/api/v1/auth/register')return fail(res,403);
    if(!actor||actor.until<=Date.now()){
      if(path.startsWith('/api/')||!get)return fail(res,401);
      if(path==='/'||req.headers['sec-fetch-mode']==='navigate'){
        res.setHeader('content-type','text/html; charset=utf-8');
        return res.end('<!doctype html><html lang="zh-Hant"><title>EnergyOps 登入</title><main style="margin:18vh auto;text-align:center;font:18px system-ui;color:#302952"><h1>EnergyOps</h1><a style="display:inline-block;background:#51418b;color:white;padding:14px 26px;border-radius:6px;text-decoration:none" href="/auth/entra/login">使用 Microsoft 公司帳號登入</a></main><script>if(location.hash.startsWith("#/energyIngestConsole/"))document.querySelector("a").href+="?review="+encodeURIComponent(location.hash)</script></html>');
      }
      return fail(res,401);
    }
    proxy(req,res,actor.id);
  }
  const web=https.createServer(tlsFiles(config.web), (req,res)=>human(req,res).catch(()=>{
    if(!res.headersSent){res.writeHead(403,{'content-type':'text/html; charset=utf-8'});res.end('登入驗證失敗或尚未獲得授權。<a href="/">返回登入</a>');}
  }));
  const local=https.createServer({...tlsFiles(config.local),ca:read(config.local.ca),requestCert:true,rejectUnauthorized:true},
    (req,res)=>{
      try{
        const path=base(req,res),role=pins.get(req.socket.getPeerCertificate().fingerprint256);
        const prefix='/api/v1/orgs/'+org+'/energy/';
        if(!role||!path.startsWith(prefix))return fail(res,403);
        const route=path.slice(prefix.length),download=route.match(/^attachments\/(\d+)\/download$/);
        if(download&&req.method==='GET'){
          if(!(grants.get(role+'/'+download[1])?.until>Date.now()))return fail(res,403);
        }else if(!policies[role].test(req.method+' '+route))return fail(res,403);
        proxy(req,res,services[role].id,(route.endsWith('/claim')||route==='archive/rent'||route==='archive/invoices')?role:null);
      }catch{fail(res,400);}
    });
  return {web,local};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const config=JSON.parse(read(process.argv[2],'utf8').replace(/^\uFEFF/,''));
  if(new URL(config.origin).port)throw Error('public_port_must_be_443');
  const servers=gateway({...config,key:process.env.EO_GATEWAY_KEY,secret:process.env.EO_ENTRA_SECRET});
  await checkCertificate(config.web,new URL(config.origin).hostname);
  await checkCertificate(config.local,'127.0.0.1');
  if(process.argv[3]==='--check'){
    console.log('Configuration and TLS certificates valid. No public listeners started.');
    process.exit(0);
  }
  servers.local.listen(config.servicePort??19443,'127.0.0.1');
  servers.web.listen(443,config.listen??'127.0.0.1');
}
