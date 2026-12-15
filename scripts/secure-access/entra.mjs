import { randomBytes, createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export const random = () => randomBytes(32).toString('base64url');
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function entra(config, transport) {
  const {tenantId, clientId, users, groups=[], origin, secret} = config;
  if (![tenantId,clientId,...groups,...Object.keys(users)].every(x=>guid.test(x)) ||
      !Object.keys(users).length || !secret) throw Error('invalid_entra_config');
  const host = 'https://login.microsoftonline.com/'+tenantId;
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
      scope:'openid',response_mode:'query',state,nonce,code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')});
    return {binding,url:host+'/oauth2/v2.0/authorize?'+params};
  }
  async function finish(params,binding){
    const state=params.get('state'), flow=pending.get(state);
    if(!flow || flow.binding!==binding || flow.until<=Date.now())throw Error('bad_state');
    pending.delete(state);
    if(params.has('error')||!params.get('code'))throw Error('no_code');
    const r=await (transport?.fetch ?? fetch)(host+'/oauth2/v2.0/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({grant_type:'authorization_code',code:params.get('code'),
        client_id:clientId,client_secret:secret,redirect_uri,code_verifier:flow.verifier})});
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
