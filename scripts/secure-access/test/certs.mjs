import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
export function certificates(dir){
  const run=(...args)=>execFileSync(process.env.OPENSSL||'openssl',args,{cwd:dir,stdio:'pipe'});
  run('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout','ca.key','-out','ca.crt','-subj','/CN=Local Test CA','-addext','basicConstraints=critical,CA:TRUE');
  const result={ca:join(dir,'ca.crt')};
  for(const role of ['server','intake','ef','unknown']){
    run('req','-newkey','rsa:2048','-nodes','-keyout',role+'.key','-out',role+'.csr','-subj','/CN='+role);
    writeFileSync(join(dir,'ext'),'basicConstraints=CA:FALSE\nsubjectAltName=IP:127.0.0.1\nextendedKeyUsage='+(role==='server'?'serverAuth':'clientAuth')+'\n');
    run('x509','-req','-in',role+'.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-days','1','-extfile','ext','-out',role+'.crt');
    result[role]={cert:join(dir,role+'.crt'),key:join(dir,role+'.key')};
  }
  run('pkcs12','-export','-out','server.pfx','-inkey','server.key','-in','server.crt','-passout','pass:temporary');
  result.pfx=join(dir,'server.pfx');
  return result;
}
