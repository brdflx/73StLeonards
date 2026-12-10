import { authenticate } from './auth.js';
import { sanitize, imageDataOK } from './sanitize.js';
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
function article(d){if(d.kind==='page')return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(d.title)+' — 73 St Leonards</title><link rel="stylesheet" href="style.css"><link rel="icon" href="favicon.svg" type="image/svg+xml"></head><body><main class="page"><header class="site-header"><h1><a href="index.html">73 St Leonards</a></h1><nav class="header-nav"><a href="about.html">About</a><a href="now.html">Now</a></nav></header><article><h2>'+esc(d.title)+'</h2>'+sanitize(d.body)+'</article></main></body></html>';return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(d.title)+' — 73 St Leonards</title><link rel="stylesheet" href="../style.css"><link rel="icon" href="../favicon.svg" type="image/svg+xml"></head><body><main class="page"><header class="site-header"><h1><a href="../index.html">73 St Leonards</a></h1><nav class="header-nav"><a href="../about.html">About</a><a href="../now.html">Now</a></nav></header><article><p class="post-date">'+esc(d.date.split('-').reverse().join('.'))+'</p><h2>'+esc(d.title)+'</h2>'+sanitize(d.body)+'</article></main></body></html>'}
function valid(d){return d && slugOK(d.slug) && typeof d.title==='string' && d.title.trim().length>0 && d.title.length<=300 && typeof d.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && typeof d.body==='string' && d.body.length<6000000}
const isPage=d=>d.kind==='page';
const good=d=>valid(d)&&(!isPage(d)||['about','now'].includes(d.slug))&&(!d.kind||['post','page'].includes(d.kind));
const draftKey=d=>'draft:'+(isPage(d)?'page:':'')+d.slug;
const sourcePath=d=>isPage(d)?d.slug+'.html':'posts/'+d.slug+'.html';
function unpack(html,slug,kind,sha){
 const m=html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
 if(!m)throw Error('Article structure not recognised');
 let body=m[1];const heading=body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
 const date=body.match(/<p class="post-date">(\d{2})\.(\d{2})\.(\d{4})<\/p>/);
 const title=(heading?.[1]||slug).replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'");
 if(heading)body=body.replace(heading[0],'');
 if(date)body=body.replace(date[0],'');
 return {kind,slug,title,date:date?date[3]+'-'+date[2]+'-'+date[1]:new Date().toISOString().slice(0,10),body:sanitize(body),sourceSha:sha};
}
async function change(env,d,remove=false){
 const branch=env.GITHUB_BRANCH,ref=await gh(env,'git/ref/heads/'+branch),parent=ref.object.sha;
 const commit=await gh(env,'git/commits/'+parent);
 const path=sourcePath(d);
 const root=await gh(env,'git/trees/'+commit.tree.sha+'?recursive=1');
 if(root.truncated)throw Error('Repository tree incomplete');
 const found=root.tree.find(x=>x.path===path);
 if(d.sourceSha&&found?.sha!==d.sourceSha)throw Error('Article changed since you opened it. Reload before editing.');
 if(!d.sourceSha&&found)throw Error('This address is already published. Open the existing article to edit it.');
 if((remove||isPage(d))&&!found)throw Error('Page or article not found.');
 const files=[];
 if(remove)files.push({path,mode:'100644',type:'blob',sha:null});
 else {
 let body=sanitize(d.body);
 const assets=new Map();
 for(const m of body.matchAll(/src="(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2})"/g)){
 const data=m[1];if(!imageDataOK(data))throw Error('Invalid image');
 if(!assets.has(data)){
 const ext=data.slice(11,data.indexOf(';')).replace('jpeg','jpg');
 const id=crypto.randomUUID();
 const imagePath='images/'+id+'.'+ext;
 const blob=await gh(env,'git/blobs','POST',{content:data.split(',')[1],encoding:'base64'});
 files.push({path:imagePath,mode:'100644',type:'blob',sha:blob.sha});
 assets.set(data,(isPage(d)?'':'../')+imagePath);
 }
 }
 body=body.replace(/src="(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2})"/g,(_,v)=>'src="'+assets.get(v)+'"');
 files.push({path,mode:'100644',type:'blob',content:article({...d,body})});
 }
 if(!isPage(d)){
 const idx=await gh(env,'contents/index.html?ref='+parent);
 let home=decode(idx.content);
 const href=path;
 const existing=new RegExp('<div class="posts">\\s*<a href="'+href.replace('.','\\.')+'">[\\s\\S]*?</a>\\s*</div>','g');
 const year=d.date.slice(0,4);
 const entry='<div class="posts"><a href="'+href+'">'+esc(d.title)+'</a></div>';
 const section=new RegExp('<section class="year">\\s*<h2>'+year+'</h2>[\\s\\S]*?</section>');
 const current=home.match(section);
 if(!remove&&current&&new RegExp(existing.source).test(current[0]))home=home.replace(current[0],s=>s.replace(existing,()=>entry));
 else{
 home=home.replace(existing,'');
 if(!remove){
 const heading=new RegExp('(<section class="year">\\s*<h2>'+year+'</h2>)');
 if(heading.test(home))home=home.replace(heading,(_,h)=>h+'\n'+entry);
 else {const marker=/<section class="year">/;if(!marker.test(home))throw Error('Homepage structure changed');home=home.replace(marker,'<section class="year"><h2>'+year+'</h2>'+entry+'</section>\n<section class="year">');}
 }
 }
 files.push({path:'index.html',mode:'100644',type:'blob',content:home});
 }
 const tree=await gh(env,'git/trees','POST',{base_tree:commit.tree.sha,tree:files});
 const next=await gh(env,'git/commits','POST',{message:(remove?'Remove: ':found?'Update: ':'Publish: ')+d.title,tree:tree.sha,parents:[parent]});
 await gh(env,'git/refs/heads/'+branch,'PATCH',{sha:next.sha,force:false});
 return next.sha;
}
export default {async fetch(req,env){
 try{
 if(!env.DRAFTS||!env.GITHUB_TOKEN)return new Response('Studio not configured',{status:503,headers});
 const auth=await authenticate(req,env);
 if(auth)return auth;
 const u=new URL(req.url);
 if(req.method!=='GET' && req.headers.get('Origin')!==u.origin)return json({error:'Invalid origin'},403);
 if(u.pathname==='/'&&req.method==='GET'){const nonce=crypto.randomUUID().replaceAll('-','');return new Response(renderStudio().replace('<script>','<script nonce="'+nonce+'">'),{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline' 'self'; img-src https: data:; font-src https://73stleonards.com; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});}
 if(u.pathname==='/api/drafts'&&req.method==='GET'){
 const entries=[];let cursor;
 do{const list=await env.DRAFTS.list({prefix:'draft:',...(cursor?{cursor}:{})});for(const k of list.keys){if(k.metadata)entries.push(k.metadata);else{const d=await env.DRAFTS.get(k.name,'json');if(d)entries.push({kind:d.kind||'post',slug:d.slug,title:d.title});}}cursor=list.list_complete?null:list.cursor;}while(cursor);
 return json(entries);
 }
 if(u.pathname==='/api/draft'&&req.method==='GET'){const kind=u.searchParams.get('kind')||'post',slug=u.searchParams.get('slug');if(!slugOK(slug)||!['post','page'].includes(kind))return json({error:'Invalid draft'},400);const d=await env.DRAFTS.get(draftKey({kind,slug}),'json');return d?json({...d,body:sanitize(d.body)}):json({error:'Draft not found'},404);}
 if(u.pathname==='/api/drafts'&&req.method==='POST'){const d=await req.json();if(!good(d))return json({error:'Enter a title, address and date; keep images under the size limit.'},400);await env.DRAFTS.put(draftKey(d),JSON.stringify({...d,body:sanitize(d.body)}),{metadata:{kind:d.kind||'post',slug:d.slug,title:d.title}});return json({ok:true});}
 if(u.pathname==='/api/draft/delete'&&req.method==='POST'){const d=await req.json();if(!slugOK(d.slug)||!['post','page'].includes(d.kind))return json({error:'Invalid draft'},400);await env.DRAFTS.delete(draftKey(d));return json({ok:true});}
 if(u.pathname==='/api/articles'&&req.method==='GET'){const f=await gh(env,'contents/index.html');const html=decode(f.content);const posts=Array.from(html.matchAll(/<a href="posts\/([a-z0-9-]+)\.html">([^<]*)<\/a>/g),m=>({slug:m[1],title:m[2].replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'"),kind:'post'}));return json([...posts,{slug:'about',title:'About',kind:'page'},{slug:'now',title:'Now',kind:'page'}]);}
 if(u.pathname==='/api/article'&&req.method==='GET'){const slug=u.searchParams.get('slug'),kind=u.searchParams.get('kind');if(!slugOK(slug)||!['post','page'].includes(kind)||(kind==='page'&&!['about','now'].includes(slug)))return json({error:'Invalid article'},400);const f=await gh(env,'contents/'+sourcePath({slug,kind}));return json(unpack(decode(f.content),slug,kind,f.sha));}
 if((u.pathname==='/api/publish'||u.pathname==='/api/article/delete')&&req.method==='POST'){const d=await req.json();const remove=u.pathname.endsWith('/delete');if(!good(d)||(remove&&(isPage(d)||!d.sourceSha)))return json({error:'Invalid article'},400);try{const sha=await change(env,d,remove);return json({ok:true,sha});}catch(e){return json({error:e.message},409);}}
 if(u.pathname==='/api/preview'&&req.method==='POST'){const d=await req.json();if(!good(d))return json({error:'Invalid article'},400);const css=await gh(env,'contents/style.css');const style=decode(css.content).replace(/url\("/g,'url("https://73stleonards.com/');let html=article(d).replace(/<link rel="stylesheet"[^>]*>/,'<style>'+style+'</style>');html=html.replace(/src="((?:\.\.\/)?images\/[^"]+)"/g,(_,v)=>'src="https://73stleonards.com/'+v.replace(/^\.\.\//,'')+'"');return json({html});}
 if(u.pathname==='/style.css'&&req.method==='GET'){const f=await gh(env,'contents/style.css');return new Response(decode(f.content),{headers:{...headers,'Content-Type':'text/css'}});}
 return new Response('Not found',{status:404,headers});
 }catch(e){return json({error:'Request failed. Check configuration or retry.'},500);}
}};
