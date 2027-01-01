// Roda o site de verdade contra o emulador do Firebase com as regras novas. Nunca fala com o banco real.
const {chromium}=require('playwright-core'), http=require('http'), fs=require('fs'), path=require('path');
const RAIZ=path.join(__dirname,'..'), NS='demo-karaoke-default-rtdb', DB='http://127.0.0.1:9000', parte=process.argv[2];
let ok=0, ruim=0; const negados=[];
const t=(nome,v,extra)=>{ if(v){ok++;console.log('ok   '+nome);}else{ruim++;console.log('FALHA '+nome+' '+(extra===undefined?'':JSON.stringify(extra)));} };
const dorme=ms=>new Promise(r=>setTimeout(r,ms));
async function rest(m,p,corpo,admin){ const r=await fetch(`${DB}/${p}.json?ns=${NS}`,{method:m,headers:admin?{Authorization:'Bearer owner'}:{},body:corpo===undefined?undefined:JSON.stringify(corpo)}); let j=null; try{j=await r.json();}catch(e){} return {s:r.status,j}; }
const ver=async p=>(await rest('GET',p,undefined,true)).j;
async function ate(nome,f,ms=15000){ const fim=Date.now()+ms; let v; while(Date.now()<fim){ try{ v=await f(); if(v) { t(nome,true); return v; } }catch(e){ v=String(e).slice(0,200); } await dorme(200); } t(nome,false,v); return null; }
const wav=(()=>{const n=8000*30,b=Buffer.alloc(44+n);b.write('RIFF',0);b.writeUInt32LE(36+n,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(8000,28);b.writeUInt16LE(1,32);b.writeUInt16LE(8,34);b.write('data',36);b.writeUInt32LE(n,40);b.fill(128,44);return b;})();
const tipos={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const srv=http.createServer((q,r)=>{ const u=decodeURIComponent(q.url.split('?')[0]); if(u==='/tom.wav'){r.writeHead(200,{'content-type':'audio/wav'});return r.end(wav);} let f=path.join(RAIZ,u); if(f.endsWith('/'))f+='index.html'; if(!f.startsWith(RAIZ)||!fs.existsSync(f)){r.writeHead(404);return r.end();}
 let c=fs.readFileSync(f); if(u.endsWith('js/config.js')) c=String(c).replace(/databaseURL: '[^']+'/,`databaseURL: '${DB}?ns=${NS}'`); r.writeHead(200,{'content-type':tipos[path.extname(f)]||'application/octet-stream'}); r.end(c); });
const YT=`window.YT={PlayerState:{PLAYING:1,PAUSED:2,ENDED:0},Player:function(id,o){var s=this;window.__yt=s;s.loadVideoById=function(){setTimeout(function(){o.events.onStateChange({data:1,target:s})},50)};s.playVideo=function(){setTimeout(function(){o.events.onStateChange({data:1,target:s})},50)};s.pauseVideo=function(){o.events.onStateChange({data:2,target:s})};s.destroy=function(){};s.setSize=function(){};s.fim=function(){o.events.onStateChange({data:0,target:s})};setTimeout(function(){o.events.onReady({target:s})},50);}};window.onYouTubeIframeAPIReady&&window.onYouTubeIframeAPIReady();`;
let nav;
async function pagina(nome,url,celular){
 const c=await nav.newContext({viewport:celular?{width:400,height:850}:{width:1600,height:900},permissions:['camera'],locale:'pt-BR'});
 await c.route(/firebaseio\.com/,r=>r.abort());
 await c.route(/youtube\.com\/iframe_api/,r=>r.fulfill({contentType:'text/javascript',body:YT}));
 await c.route(/youtube\.com\/oembed/,r=>r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({title:'Evidências - Chitãozinho & Xororó (Karaokê)'})}));
 await c.addInitScript(()=>{ window.__ytSearchStub=()=>[{id:'abcdefghijk',title:'Evidências Karaokê'}]; window.__deezerTrackStub=id=>({id,title:'x',preview:'/tom.wav',artist:{name:'x'},album:{cover_big:'https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg'}}); window.__deezerStub=()=>[]; window.confirm=()=>true; });
 const p=await c.newPage(); p.nome=nome;
 p.on('console',m=>{ const x=m.text(); if(/permission[_ ]denied/i.test(x)) negados.push(nome+': '+x.slice(0,300)); });
 p.on('pageerror',e=>{ const x=String(e); if(/permission[_ ]denied/i.test(x)) negados.push(nome+': '+x.slice(0,300)); else console.log('  erro na página',nome,x.slice(0,200)); });
 await p.goto('http://127.0.0.1:8080/'+url); return p; }
const clica=(p,s)=>p.evaluate(s=>{const e=document.querySelector(s); if(!e) throw new Error('sem '+s); e.click();},s);
const some=(p,s)=>p.evaluate(s=>{const e=document.querySelector(s);return !!e&&!e.hidden&&e.getClientRects().length>0;},s);
async function entra(nome,base,foto,sala){ const p=await pagina(nome,base+'jogador.html'+(sala?'?sala='+sala:''),true);
 if(foto){ await clica(p,'#photoBtn'); await dorme(1500); await clica(p,'#photoBtn'); await dorme(400); }
 await p.fill('#nameInput',nome); await clica(p,'#joinBtn'); p.id_=await p.evaluate(()=>{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(/_id$/.test(k))return localStorage.getItem(k);}}); return p; }
async function pede(p){ await clica(p,'#joinQueueBtn'); await p.fill('#linkInput','https://youtu.be/abcdefghijk'); await p.evaluate(()=>document.getElementById('linkForm').requestSubmit()); }
async function reset(tv,no,antigo){ await clica(tv,'#btnReset'); await tv.fill('#resetInput','APAGAR'); await tv.evaluate(()=>document.getElementById('resetForm').requestSubmit()); await ate('Reset apaga a sala',async()=>{const v=await ver(no);return v===null||Object.keys(v).every(k=>k==='participants'||k==='mode');}); }

async function karaoke(base,antigo){
 const tv=await pagina('TV',base+'index.html'); await clica(tv,'#startBtn');
 const a=await entra('Ana',base,true), b=await entra('Beto',base), c=await entra('Caio',base);
 await ate('três celulares na sala',async()=>Object.keys(await ver('karaoke/participants')||{}).length===3);
 if(!antigo) await ate('foto de quem entrou',async()=>Object.values(await ver('karaoke/participants')).some(x=>(x.photo||'').startsWith('data:image/')));
 await pede(a); await ate('Ana na fila com foto',async()=>{const q=Object.values(await ver('karaoke/queue')||{});return q.length===1&&q[0].name==='Ana'&&q[0].photo;});
 await pede(b); await ate('Beto na fila',async()=>Object.keys(await ver('karaoke/queue')||{}).length===2);
 await dorme(5000);
 for(let i=0;i<6;i++) await clica(b,'#applauseBtn'); await clica(c,'#applauseBtn');
 await clica(b,'.emoji-btn'); await clica(c,'.phrase-btn');
 await ate('aplausos contados',async()=>(await ver('karaoke/applause'))===7);
 await ate('reações mostradas e apagadas pela TV',async()=>(await ver('karaoke/reactions'))===null);
 await clica(b,'#photoCaptureBtn'); await dorme(1500); await clica(b,'#captureBtn'); await dorme(300); await clica(b,'#sendPhotoBtn');
 await ate('foto do palco enviada',async()=>Object.values(await ver('karaoke/photos')||{}).some(x=>x.image.startsWith('data:image/')&&x.singerId));
 await clica(tv,'#btnVote'); await ate('votação aberta',async()=>(await ver('karaoke/voting/active'))===true); await dorme(3500);
 for(const [p,v] of [[b,5],[c,4]]){ await clica(p,`.vote-star[data-value="${v}"]`); if(antigo){await dorme(200);await clica(p,'#voteBtn');} }
 await ate('dois votos gravados',async()=>{const v=await ver('karaoke/voting');return v&&(v.votes?Object.keys(v.votes).length===2:v.active===false);},6000);
 await ate('resultado e placar da Ana',async()=>(await ver('karaoke/lastResult/singerName'))==='Ana'&&(await ver('karaoke/scores/Ana/points'))>0,45000);
 await ate('fotos e aplausos limpos depois da música',async()=>(await ver('karaoke/photos'))===null&&(await ver('karaoke/applause'))===0);
 await ate('Ana saiu da fila',async()=>Object.keys(await ver('karaoke/queue')||{}).length===1);
 if(!antigo){
  await ate('vídeo de quem ganha: músicas chegam ao celular da Ana',()=>some(a,'#clipeCard'),30000);
  const fotos=await a.evaluate(()=>new Promise(r=>{const q=indexedDB.open('karaoke-noite-cel-principal');q.onsuccess=()=>{const g=q.result.transaction('x').objectStore('x').getAllKeys();g.onsuccess=()=>r(g.result.filter(k=>String(k).startsWith('f|')).length);};}));
  t('vídeo de quem ganha: a foto chega junto',fotos===1,fotos);
  await ate('nada sobra do vídeo no banco',async()=>(await ver('karaoke/clipe'))===null);
  // duelo no Karaokê normal
  await dorme(6000); await ate('Beto pode chamar alguém',()=>b.evaluate(()=>!!document.querySelector('#duelInvitePeople .d-pbtn')));
  await b.evaluate(()=>{[...document.querySelectorAll('#duelInvitePeople .d-person')].find(x=>x.textContent.includes('Caio')).querySelector('button').click();});
  await ate('convite chega ao Caio',()=>some(c,'#inviteAccept')); await clica(c,'#inviteDecline');
  await ate('recusa gravada',async()=>Object.values(await ver('karaoke/queue'))[0].partnerStatus==='declined'); await dorme(600);
  await b.evaluate(()=>{[...document.querySelectorAll('#duelInvitePeople .d-person')].find(x=>x.textContent.includes('Ana')).querySelector('button').click();});
  await ate('convite chega à Ana',()=>some(a,'#inviteAccept')); await clica(b,'#undoDuelBtn'); await ate('convite desfeito',async()=>!Object.values(await ver('karaoke/queue'))[0].partner); await dorme(600);
  await b.evaluate(()=>{[...document.querySelectorAll('#duelInvitePeople .d-person')].find(x=>x.textContent.includes('Ana')).querySelector('button').click();});
  await ate('convite de novo',()=>some(a,'#inviteAccept')); await clica(a,'#inviteAccept');
  await ate('duelo aceito e vez marcada',async()=>{const q=Object.values(await ver('karaoke/queue'))[0];return q.partnerStatus==='accepted'&&q.turn==='a';});
  await ate('a vez troca',async()=>Object.values(await ver('karaoke/queue'))[0].turn==='b',26000);
  await tv.evaluate(()=>window.__yt.fim()); await ate('fim do vídeo abre a votação do duelo',async()=>(await ver('karaoke/voting/duel'))===true); await dorme(3500);
  await clica(c,'#voteDuelA'); await ate('Beto vence o duelo',async()=>(await ver('karaoke/lastResult/winner'))==='a'&&(await ver('karaoke/scores/Beto/points'))===100&&(await ver('karaoke/scores/Ana/points'))>0,45000);
 }
 await dorme(5000); await pede(c); await ate('Caio na fila',async()=>Object.values(await ver('karaoke/queue')||{}).some(x=>x.name==='Caio'));
 if(antigo) { await dorme(500); }
 await clica(tv,'#btnSkip'); await dorme(200); await clica(tv,'#btnSkip');
 if(!antigo) await ate('Pular tira da fila',async()=>(await ver('karaoke/queue'))===null);
 await dorme(1500); if(antigo) await rest('DELETE','karaoke/queue',undefined,true); await dorme(1500);
 await pede(c); await ate('Caio volta à fila',async()=>Object.values(await ver('karaoke/queue')||{}).some(x=>x.name==='Caio')); await dorme(500); await clica(c,'#leaveQueueBtn'); await ate('sair da fila',async()=>!Object.values(await ver('karaoke/queue')||{}).some(x=>x.name==='Caio'));
 await c.context().close(); await ate('celular que fecha sai da lista',async()=>!Object.values(await ver('karaoke/participants')||{}).some(x=>x.name==='Caio'));
 await reset(tv,'karaoke');
}
async function jogos(){
 const sala='ensaio', no='karaoke_ensaio';
 const tv=await pagina('TV','index.html?sala='+sala); await clica(tv,'#startBtn');
 const a=await entra('Ana','',true,sala), b=await entra('Beto','',false,sala), c=await entra('Caio','',false,sala), g={Ana:a,Beto:b,Caio:c}; const todos=[a,b,c];
 await ate('três celulares na sala com nome',async()=>Object.keys(await ver(no+'/participants')||{}).length===3);
 const escolhe=async m=>{ await clica(tv,`[data-mode="${m}"]`); };
 // Qual é a Música
 await escolhe('quiz'); await ate('modo Qual é a Música',async()=>(await ver(no+'/mode'))==='quiz'); await dorme(1200); await clica(tv,'#quizStart');
 const rodadas=async(nome,n)=>{ let certas=0; for(let i=1;i<=n;i++){
   const fim=Date.now()+20000; let q; while(Date.now()<fim){ q=await ver(no+'/quiz'); if(q&&q.phase==='playing'&&q.round===i) break; await dorme(100); }
   if(!q||q.phase!=='playing'||q.round!==i){ t(`${nome}: rodada ${i} começa`,false,q); return; }
   await dorme(250); let k=0; for(const p of todos){ try{ await p.evaluate(j=>{const x=document.querySelectorAll('#qOptions .quiz-btn');if(x.length)x[j].click();},(k++)%4);}catch(e){} }
   await dorme(300); const r=Object.keys(await ver(no+'/quizAnswers/'+q.id)||{}).length; if(r===(q.hummerId?2:3)) certas++; else console.log('  respostas',i,r);
   await clica(tv,'#btnQuizReveal'); const f2=Date.now()+5000; while(Date.now()<f2&&(await ver(no+'/quiz/phase'))!=='reveal') await dorme(80);
   await dorme(150); await clica(tv,'#btnQuizNext'); }
   t(`${nome}: ${n} rodadas, todas as respostas gravadas`,certas===n,certas);
   await ate(`${nome}: fim de jogo`,async()=>(await ver(no+'/quiz/phase'))==='end'); };
 await rodadas('Qual é a Música',10);
 t('Qual é a Música: campeão e placar no banco',!!(await ver(no+'/quiz/board'))&&Object.keys(await ver(no+'/quizScores')||{}).length>0);
 t('músicas tocadas lembradas',Object.keys(await ver(no+'/played')||{}).length>=10);
 await escolhe('artist'); await rodadas('Quem Canta Essa',10);
 await escolhe('hum'); await rodadas('Cantarola',10);
 // Duelo
 await escolhe('duel'); await ate('Duelo: montagem',async()=>(await ver(no+'/duel/phase'))==='setup'); await dorme(800);
 await a.evaluate(()=>{[...document.querySelectorAll('.d-person')].find(x=>x.textContent.includes('Beto')&&x.textContent.includes('Desafiar')).querySelector('button').click();});
 await ate('Duelo: desafio pelo celular',async()=>{const d=await ver(no+'/duel');return d.a&&d.b&&d.a.name==='Ana'&&d.b.name==='Beto'&&!!d.a.photo;}); await dorme(500);
 await a.fill('#dSearchInput','Evidências'); await a.evaluate(()=>document.getElementById('dSearchForm').requestSubmit()); await dorme(700); await clica(a,'#dResults .result-item'); await ate('Duelo: música pelo celular',async()=>(await ver(no+'/duel/song/videoId'))==='abcdefghijk');
 await clica(a,'#dSurprise'); await ate('Duelo: música surpresa',async()=>{const d=await ver(no+'/duel');return d.wantSurprise&&d.song&&d.song.a;});
 await clica(tv,'#btnQuizNext'); await ate('Duelo: sorteio',async()=>(await ver(no+'/duel/phase'))==='draw'); await clica(tv,'#btnQuizNext'); await ate('Duelo: cantando',async()=>(await ver(no+'/duel/phase'))==='singing');
 await ate('Duelo: a vez troca',async()=>(await ver(no+'/duel/turn'))==='b',26000); await tv.evaluate(()=>window.__yt.fim());
 await ate('Duelo: votação',async()=>(await ver(no+'/duel/phase'))==='voting'); await dorme(500); await clica(c,'#dVoteA'); await ate('Duelo: voto gravado',async()=>Object.keys(await ver(no+'/duel/votes')||{}).length===1);
 await ate('Duelo: resultado',async()=>(await ver(no+'/duel/winner'))==='a',20000);
 await escolhe('karaoke'); await ate('volta ao Karaokê',async()=>(await ver(no+'/mode'))==='karaoke'&&(await ver(no+'/duel'))===null);
 await reset(tv,no);
 // página de diagnóstico
 const d=await pagina('Diagnóstico','teste.html'); await dorme(1500); await clica(d,'#writeBtn'); await dorme(1000); await clica(d,'#readBtn'); await dorme(1000); const log=await d.textContent('#firebaseLog');
 t('teste.html grava, apaga e lê',/Escrita ok/.test(log)&&/apagado/.test(log)&&/Leitura ok/.test(log)&&!/Falhou/.test(log),log.slice(-300));
 // prova de que o teste enxerga bloqueio
 const antes=negados.length; await a.evaluate(()=>firebase.database().ref('invasor').set(1).catch(()=>{})); await dorme(800); t('o teste enxerga quando o banco bloqueia',negados.length>antes); negados.length=antes;
}
async function ataques(){
 const foto='data:image/jpeg;base64,'+'A'.repeat(60000), g='A'.repeat(800000);
 await rest('PUT','karaoke',{queue:{q1:{name:'Ana',song:'x',videoId:'abcdefghijk',timestamp:1}},scores:{Ana:{name:'Ana',points:5}},voting:{active:true}},true); await rest('PUT','outra_coisa',{a:1},true);
 const nega=async(n,m,p,c)=>{const r=await rest(m,p,c);t('bloqueia: '+n,r.s===401||r.s===403||r.s===400,r);}, passa=async(n,m,p,c)=>{const r=await rest(m,p,c);t('permite: '+n,r.s===200,r);};
 await nega('ler o banco inteiro','GET',''); await nega('apagar o banco inteiro','DELETE',''); await nega('trocar o banco inteiro','PUT','',{x:1}); await nega('gravar na raiz aos pedaços','PATCH','',{x:1});
 await nega('ler outro lugar','GET','outra_coisa'); await nega('gravar outro lugar','PUT','outra_coisa/b',1); await nega('apagar outro lugar','DELETE','outra_coisa'); await nega('criar lugar novo','PUT','lixo',{a:1}); await nega('sala com nome parecido','PUT','karaokeX/mode','quiz');
 await nega('sala com nome enorme','PUT','karaoke_'+'a'.repeat(60)+'/mode','quiz');
 await nega('trocar a sala inteira por lixo','PUT','karaoke',{lixo:1}); await nega('pasta estranha na sala','PUT','karaoke/arquivos',{a:g});
 await nega('foto que não é imagem','PUT','karaoke/photos/f1',{image:'<script>',singerId:'q1'}); await nega('foto grande demais','PUT','karaoke/photos/f1',{image:'data:image/jpeg;base64,'+g,singerId:'q1'}); await passa('foto comum','PUT','karaoke/photos/f1',{image:foto,singerId:'q1',senderName:'Beto',timestamp:1});
 await nega('pedido sem nome','PUT','karaoke/queue/q2',{song:'x'}); await nega('pedido com campo a mais','PUT','karaoke/queue/q2',{name:'x',timestamp:1,lixo:g}); await nega('nome enorme','PUT','karaoke/participants/p1',{name:g,timestamp:1}); await nega('placar com texto','PUT','karaoke/scores/Ana',{name:'Ana',points:'mil'}); await nega('texto enorme na votação','PUT','karaoke/voting',{active:true,singerName:g}); await nega('lixo fundo no jogo','PUT','karaoke/quiz',{phase:'x',a:{b:{c:{d:{e:1}}}}}); await nega('apagar o placar todo de uma vez','DELETE','karaoke/scores');
 await nega('voto sem votação','PUT','karaoke_ensaio/voting/votes/p1',5); await passa('voto','PUT','karaoke/voting/votes/p1',5); await nega('mexer na vez de um pedido que já saiu','PUT','karaoke/queue/nao_existe/turn','a');
 await passa('ler a sala (continua aberto)','GET','karaoke'); await passa('Reset da sala (continua aberto)','DELETE','karaoke'); t('outro lugar ficou intacto',(await ver('outra_coisa/a'))===1);
}
(async()=>{ srv.listen(8080,'127.0.0.1'); if(parte!=='ataques') nav=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
 try{ if(parte==='ataques') await ataques(); else if(parte==='karaoke') await karaoke(''); else if(parte==='antigo') await karaoke('antigo/',true); else await jogos(); }catch(e){ ruim++; console.log('FALHA geral',e.stack||e); }
 if(parte!=='ataques') t('nenhum bloqueio durante o jogo',!negados.length,[...new Set(negados)].slice(0,8));
 console.log(`\n${parte}: ${ok} certos, ${ruim} falhas`); process.exit(ruim?1:0); })();
