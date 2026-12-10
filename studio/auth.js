import { SignJWT, jwtVerify } from 'jose';

const origin='https://73stleonards-studio.paolo-cad.workers.dev';
const callback=origin+'/auth/callback';
const owner=317037676;
const stateName='__Host-studio-oauth';
const sessionName='__Host-studio-session';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const key=async(env,purpose)=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(purpose+'\0'+env.GITHUB_CLIENT_SECRET)));
const cookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const getCookie=(req,name)=>req.headers.get('Cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1);
async function sign(env,purpose,payload,age){
 return new SignJWT(payload).setProtectedHeader({alg:'HS256'}).setIssuer(origin).setAudience(purpose).setIssuedAt().setExpirationTime(age+'s').sign(await key(env,purpose));
}
async function verify(req,env,purpose,name){
 try{const token=getCookie(req,name);if(!token)return null;return (await jwtVerify(token,await key(env,purpose),{issuer:origin,audience:purpose,algorithms:['HS256']})).payload;}catch{return null;}
}
const redirect=(location,cookies=[])=>{const h=new Headers({...headers,Location:location});for(const c of cookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h});};
const text=(message,status)=>new Response(message,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
export async function authenticate(req,env){
 const u=new URL(req.url);
 if(u.origin!==origin)return text('Unexpected Studio host',403);
 if(!env.GITHUB_CLIENT_ID||!env.GITHUB_CLIENT_SECRET)return text('OAuth not configured',503);
 if(u.pathname==='/auth/login'&&req.method==='GET'){
  const state=random(),verifier=random();
  const challenge=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
  const ticket=await sign(env,'oauth',{state,verifier},600);
  const params=new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:callback,state,code_challenge:challenge,code_challenge_method:'S256',login:'brdflx'});
  return redirect('https://github.com/login/oauth/authorize?'+params,[cookie(stateName,ticket,600)]);
 }
 if(u.pathname==='/auth/callback'&&req.method==='GET'){
  const ticket=await verify(req,env,'oauth',stateName);
  const code=u.searchParams.get('code');
  if(!ticket||!code||ticket.state!==u.searchParams.get('state'))return text('Login expired or invalid. Return to the Studio and try again.',403);
  const r=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:callback,code_verifier:ticket.verifier})});
  const result=await r.json();
  if(!r.ok||!result.access_token)return text('GitHub sign-in failed. Please try again.',403);
  const profile=await fetch('https://api.github.com/user',{headers:{Authorization:'Bearer '+result.access_token,Accept:'application/vnd.github+json','User-Agent':'73StLeonards-Studio'}});
  if(!profile.ok)return text('Could not verify GitHub identity',403);
  const user=await profile.json();
  if(user.id!==owner)return text('This Studio is private.',403);
  const session=await sign(env,'session',{sub:String(owner)},28800);
  return redirect('/',[cookie(stateName,'',0),cookie(sessionName,session,28800)]);
 }
 const session=await verify(req,env,'session',sessionName);
 if(u.pathname==='/auth/logout'&&req.method==='POST'){
  if(req.headers.get('Origin')!==origin)return text('Invalid origin',403);
  return redirect('/',[cookie(sessionName,'',0),cookie(stateName,'',0)]);
 }
 if(session?.sub===String(owner))return null;
 if(u.pathname==='/'&&req.method==='GET')return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>73 St Leonards — Studio</title><style>body{font:16px system-ui,sans-serif;margin:64px auto;padding:0 24px;max-width:620px}h1{font-size:18px}a{display:inline-block;background:#111;color:white;text-decoration:none;padding:12px 18px}</style><h1>73 St Leonards — Studio</h1><p>Private editorial workspace.</p><a href="/auth/login">Sign in with GitHub</a></html>',{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"}});
 return text('Unauthorized',401);
}
