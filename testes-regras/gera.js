const fs=require('fs');
const S=n=>({'.validate':`newData.isString()&&newData.val().length<${n}`}), N={'.validate':'newData.isNumber()'};
const F={'.validate':"newData.isString()&&newData.val().length<700001&&newData.val().beginsWith('data:image/')"};
const no={'.validate':false}, w={'.write':true};
const sala="($sala=='karaoke'||$sala.beginsWith('karaoke_'))&&$sala.length<33";
// Nós que só a TV monta: aceita os campos dela, com texto limitado em qualquer nível.
const T="newData.hasChildren()||!newData.isString()||newData.val().length<700001";
const fundo={'$a':{'.validate':T,'$b':{'.validate':T,'$c':{'.validate':T,'$d':no}}}};
const so=(f)=>({...f,'$x':no});
const pessoa=so({id:S(60),name:S(60),photo:F});
const R={rules:{
 karaoke_diagnostico:{'.read':true,...w,...so({mensagem:S(60),timestamp:N})},
 $sala:{'.read':sala,'.write':`${sala}&&!newData.exists()`,'.validate':sala,
  mode:{...w,...S(20)},
  applause:{...w,...N},
  applauseBy:{...w,$id:N},
  participants:{$id:{...w,'.validate':"newData.hasChild('name')&&$id.length<60",...so({name:S(60),photo:F,timestamp:N})}},
  queue:{$id:{...w,'.validate':"newData.hasChildren(['name','timestamp'])",...so({playerId:S(60),odPlayerId:S(60),name:S(60),photo:F,song:S(300),videoId:S(12),timestamp:N,partner:pessoa,partnerStatus:S(12),turn:S(2)})}},
  reactions:{$id:{...w,'.validate':"newData.hasChild('type')",...so({type:S(12),value:S(80),name:S(60),photo:F,timestamp:N})}},
  photos:{...w,$id:{'.validate':"newData.hasChildren(['image','singerId'])",...so({image:F,senderName:S(60),senderPhoto:F,singerId:S(60),timestamp:N})}},
  scores:{$nome:{...w,...so({name:S(60),points:N,best:N,songs:N,last:N})}},
  quizScores:{...w,$nome:so({name:S(60),points:N})},
  played:{...w,$musica:N},
  quizAnswers:{$rodada:{$id:{...w,'.validate':"newData.hasChild('choice')",...so({choice:N,ms:N,name:S(60)})}}},
  voting:{...w,'.validate':"newData.hasChild('active')",...fundo},
  lastResult:{...w,'.validate':"newData.hasChild('finishedAt')",...fundo},
  quiz:{...w,'.validate':"newData.hasChild('phase')",...fundo},
  duel:{...w,'.validate':"newData.hasChildren(['id','phase'])",...fundo},
  clipe:{$id:{...w,'.validate':"newData.hasChildren(['pub','nome'])",...so({pub:S(300),nome:S(60),tem:S(20000),tv:{$tv:so({pub:S(300),total:N,p:{$n:S(2000000)}})}})}},
  $x:no}}};
// uma linha por item da sala: curto para colar
const J=JSON.stringify; const r=R.rules, s=r.$sala;
let o='{"rules":{\n"karaoke_diagnostico":'+J(r.karaoke_diagnostico)+',\n"$sala":{\n'+Object.keys(s).map(k=>J(k)+':'+J(s[k])).join(',\n')+'\n}}}\n';
JSON.parse(o); fs.writeFileSync(__dirname+'/regras-novas.json',o); console.log(o.length);
