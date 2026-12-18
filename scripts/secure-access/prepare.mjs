import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,X509Certificate} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkCertificate} from './gateway.mjs';

export function registerApp(folder){
  const passphrase=process.env.EO_APP_KEY_PASSWORD;
  if(!passphrase || passphrase.length<20)throw Error('set_strong_EO_APP_KEY_PASSWORD');
  const dir=resolve(folder);
  mkdirSync(dir,{mode:0o700}); // 只建立新目錄，不覆蓋現有金鑰
  const key=join(dir,'entra.key'), cert=join(dir,'entra.cer');
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
  writeFileSync(key,privateKey.export({format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase}),
    {flag:'wx',mode:0o600});
  execFileSync(process.env.OPENSSL||'openssl',['req','-new','-x509','-sha256','-key',key,
    '-passin','env:EO_APP_KEY_PASSWORD','-out',cert,'-days','365','-subj','/CN=EnergyOps Entra Web',
    '-addext','basicConstraints=critical,CA:FALSE','-addext','keyUsage=critical,digitalSignature'],{stdio:'pipe'});
  const x=new X509Certificate(readFileSync(cert));
  if(x.ca||!x.checkPrivateKey(privateKey))throw Error('keypair_check_failed');
  return {uploadPublicOnly:cert,sha256:x.fingerprint256,expires:x.validTo};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,file,host,ca]=process.argv.slice(2);
  if(mode==='app'&&file) console.log(registerApp(file));
  else if(mode==='pfx'&&file&&host){
    if(!/^[a-z0-9.-]+$/i.test(host)||!host.includes('.'))throw Error('expected_hostname_only');
    await checkCertificate({pfx:file,passwordEnv:'EO_TLS_PASSWORD',ca},host);
    console.log('TLS certificate OK. Web redirect URI: https://'+host.toLowerCase()+'/auth/entra/callback');
  }else throw Error('prepare.mjs app NEW_DIRECTORY | pfx SITE.pfx FQDN [CA.pem]');
}
