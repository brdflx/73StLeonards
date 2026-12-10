import { jwtVerify, createRemoteJWKSet } from 'jose';
import { sanitize } from './sanitize.js';
import { renderStudio } from './ui.js';

const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json = (x,status=200)=>Response.json(x,{status,headers});
const esc = s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slugOK = s=>typeof s==='string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length<=100;
async function gh(env,path,method='GET',body){
 const r=await fetch('https://api.github.com/repos/'+env.GITHUB_REPO+'/'+path,{method,headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,'User-Agent':'73StLeonards-Studio',Accept:'application/vnd.github+json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok) throw new Error('GitHub request failed: '+r.status);
 return r.json();
}
const decode=s=>new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
const encode=s=>{let b=new TextEncoder().encode(s),v='';for(let i=0;i<b.length;i++)v+=String.fromCharCode(b[i]);return btoa(v)};
function article(d){return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(d.title)+' — 73 St Leonards</title><link rel="stylesheet" href="../style.css"><link rel="icon" href="../favicon.svg" type="image/svg+xml"></head><body><main class="page"><header class="site-header"><h1><a href="../index.html">73 St Leonards</a></h1><nav class="header-nav"><a href="../about.html">About</a><a href="../now.html">Now</a></nav></header><article><p class="post-date">'+esc(d.date.split('-').reverse().join('.'))+'</p><h2>'+esc(d.title)+'</h2>'+sanitize(d.body)+'</article></main></body></html>'}
function valid(d){return d && slugOK(d.slug) && typeof d.title==='string' && d.title.trim().length>0 && d.title.length<=300 && typeof d.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && typeof d.body==='string' && d.body.length<500000}
async function publish(env,d){
 const branch=env.GITHUB_BRANCH;
 const ref=await gh(env,'git/ref/heads/'+branch);
 const parent=ref.object.sha;
 const commit=await gh(env,'git/commits/'+parent);
 const idx=await gh(env,'contents/index.html?ref='+parent);
 let home=decode(idx.content);
 const href='posts/'+d.slug+'.html';
 const entry='<div class="posts"><a href="'+href+'">'+esc(d.title)+'</a></div>';
 const year=d.date.slice(0,4);
 const existing=new RegExp('<div class="posts">\\s*<a href="'+href.replace('.','\\.')+'">[\\s\\S]*?</a>\\s*</div>','g');
 home=home.replace(existing,'');
 const heading=new RegExp('(<section class="year">\\s*<h2>'+year+'</h2>)');
 if(heading.test(home)) home=home.replace(heading,(_,h)=>h+'\n'+entry);
 else {const marker=/<section class="year">/; if(!marker.test(home))throw new Error('Homepage structure changed');home=home.replace(marker,'<section class="year"><h2>'+year+'</h2>'+entry+'</section>\n<section class="year">');}
 const tree=await gh(env,'git/trees','POST',{base_tree:commit.tree.sha,tree:[{path:href,mode:'100644',type:'blob',content:article(d)},{path:'index.html',mode:'100644',type:'blob',content:home}]});
 const next=await gh(env,'git/commits','POST',{message:'Publish: '+d.title,tree:tree.sha,parents:[parent]});
 await gh(env,'git/refs/heads/'+branch,'PATCH',{sha:next.sha,force:false});
 return next.sha;
}
export default {async fetch(req,env){
 try{
 if(!env.ACCESS_ISSUER||!env.ACCESS_AUD||!env.DRAFTS||!env.GITHUB_TOKEN)return new Response('Studio not configured',{status:503,headers});
 const issuer=env.ACCESS_ISSUER.replace(/\/$/,'');
 const token=req.headers.get('Cf-Access-Jwt-Assertion');
 if(!token)return new Response('Unauthorized',{status:401,headers});
 try{await jwtVerify(token,createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs')),{issuer,audience:env.ACCESS_AUD,algorithms:['RS256']});}catch{return new Response('Unauthorized',{status:401,headers});}
 const u=new URL(req.url);
 if(req.method!=='GET' && req.headers.get('Origin')!==u.origin)return json({error:'Invalid origin'},403);
 if(u.pathname==='/')return new Response(renderStudio(),{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' 'self'; img-src https: data:; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
 if(u.pathname==='/api/drafts'&&req.method==='GET'){const list=await env.DRAFTS.list({prefix:'draft:'});return json(await Promise.all(list.keys.map(k=>env.DRAFTS.get(k.name,'json'))));}
 if(u.pathname==='/api/drafts'&&req.method==='POST'){const d=await req.json();if(!valid(d))return json({error:'Invalid article'},400);await env.DRAFTS.put('draft:'+d.slug,JSON.stringify(d));return json({ok:true});}
 if(u.pathname==='/api/publish'&&req.method==='POST'){const d=await req.json();if(!valid(d))return json({error:'Invalid article'},400);const sha=await publish(env,d);return json({ok:true,sha});}
 if(u.pathname==='/api/preview'&&req.method==='POST'){const d=await req.json();if(!valid(d))return json({error:'Invalid article'},400);return json({html:article(d)});}
 if(u.pathname==='/style.css'&&req.method==='GET'){const f=await gh(env,'contents/style.css');return new Response(decode(f.content),{headers:{...headers,'Content-Type':'text/css'}});}
 return new Response('Not found',{status:404,headers});
 }catch(e){return json({error:'Request failed. Check configuration or retry.'},500);}
}};
