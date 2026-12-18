import { randomBytes, createHash, createPrivateKey, X509Certificate, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SignJWT, createRemoteJWKSet, jwtVerify } from 'jose';

export const random = () => randomBytes(32).toString('base64url');
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function clientAuth(config, audience) {
  const {entraCertificate:files, secret, clientId}=config;
  if (!files) {
    if (!secret) throw Error('missing_entra_credential');
    return async()=>({client_secret:secret});
  }
  if (secret) throw Error('ambiguous_entra_credential');
  const cert=new X509Certificate(readFileSync(files.cert));
  const passphrase=files.passwordEnv ? process.env[files.passwordEnv] : undefined;
  if(files.passwordEnv&&!passphrase) throw Error('missing_application_key_password');
  const key=createPrivateKey({key:readFileSync(files.key),passphrase});
  if(cert.ca || key.asymmetricKeyType!=='rsa' || !(key.asymmetricKeyDetails.modulusLength>=2048)
     || !cert.checkPrivateKey(key)) throw Error('invalid_application_certificate');
  const thumbprint=createHash('sha256').update(cert.raw).digest('base64url');
  function checkTime(){
    if(Date.now()<Date.parse(cert.validFrom)||Date.now()>=Date.parse(cert.validTo))
      throw Error('application_certificate_outside_validity');
  }
  checkTime();
  return async()=>{
    checkTime();
    const now=Math.floor(Date.now()/1000);
    const assertion=await new SignJWT({}).setProtectedHeader({alg:'PS256',typ:'JWT','x5t#S256':thumbprint})
      .setAudience(audience).setIssuer(clientId).setSubject(clientId).setJti(randomUUID())
      .setIssuedAt(now).setNotBefore(now-5).setExpirationTime(now+180).sign(key);
    return {client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',client_assertion:assertion};
  };
}

export function entra(config, transport) {
  const {tenantId, clientId, users, groups=[], origin} = config;
  if (![tenantId,clientId,...groups,...Object.keys(users)].every(x=>guid.test(x)) ||
      !Object.keys(users).length) throw Error('invalid_entra_config');
  const host = 'https://login.microsoftonline.com/'+tenantId;
  const tokenUrl=host+'/oauth2/v2.0/token';
  const credentials=clientAuth(config,tokenUrl);
  const issuer = host+'/v2.0';
  const redirect_uri = origin+'/auth/entra/callback';
  const jwks = transport?.jwks ?? createRemoteJWKSet(new URL(host+'/discovery/v2.0/keys'));
  const pending = new Map();
  function start(review){
    const returnTo=/^#\/energyIngestConsole\/\d+\?item=\d+&org=\d+$/.test(review)?'/admin/'+review:'/admin/';
    const state=random(), nonce=random(), verifier=random(), binding=random();
    for(const [id,x] of pending) if(x.until<=Date.now())pending.delete(id);
    if(pending.size>=1000)throw Error('too_many_pending');
    pending.set(state,{returnTo,nonce,verifier,binding,until:Date.now()+300000});
    const params=new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri,
      scope:'openid profile',response_mode:'query',state,nonce,code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')});
    return {binding,url:host+'/oauth2/v2.0/authorize?'+params};
  }
  async function finish(params,binding){
    const state=params.get('state'), flow=pending.get(state);
    if(!flow || flow.binding!==binding || flow.until<=Date.now())throw Error('bad_state');
    pending.delete(state);
    if(params.has('error')||!params.get('code'))throw Error('no_code');
    const r=await (transport?.fetch ?? fetch)(tokenUrl,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({grant_type:'authorization_code',code:params.get('code'),
        client_id:clientId,...await credentials(),redirect_uri,code_verifier:flow.verifier})});
    if(!r.ok)throw Error('exchange_failed');
    const {payload:p}=await jwtVerify((await r.json()).id_token,jwks,{
      issuer,audience:clientId,algorithms:['RS256'],requiredClaims:['exp','iat','sub','tid','oid','nonce'],
      maxTokenAge:'10m',clockTolerance:10});
    if(p.tid!==tenantId||p.nonce!==flow.nonce||!guid.test(p.oid)||!Object.hasOwn(users,p.oid)||
       (groups.length&&(!Array.isArray(p.groups)||!groups.some(g=>p.groups.includes(g))))) throw Error('not_allowed');
    return {returnTo:flow.returnTo,id:users[p.oid],until:Math.min(p.exp*1000,Date.now()+3600000)};
  }
  return {start,finish};
}
