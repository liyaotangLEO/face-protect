'use strict'
const fs=require('node:fs'), path=require('node:path'), os=require('node:os')
const {spawnSync}=require('node:child_process'), {createHash}=require('node:crypto')
const sharp=require(require.resolve('sharp',{paths:[__dirname,path.join(os.homedir(),'.cache','face-protect')]}))
const [op,dir,...argv]=process.argv.slice(2)
const check=(ok,msg)=>{if(!ok) throw Error(msg)}
const hash=buf=>createHash('sha256').update(buf).digest('hex')
const file=n=>path.join(dir,n)
const get=n=>JSON.parse(fs.readFileSync(file(n),'utf8'))
const save=(n,d)=>fs.writeFileSync(file(n),d,{flag:'wx'})
const json=(n,d)=>save(n,JSON.stringify(d,null,2))
const side=360
const png=(pixels,width,height)=>sharp(pixels,{raw:{width,height,channels:3}})
const read=async src=>sharp(src).autoOrient().toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})
const idlist=xs=>xs.map(x=>x.id)
function ids(s,faces){
  const a=(s||'').normalize('NFKC').trim().replace(/[，,、;；]+/g,' ').trim().split(/\s+/)
  check(a.every(x=>/^\d+$/.test(x)&&faces.some(f=>f.id===Number(x))),'编号为空或越界，请按本图宫格重新选择。')
  return [...new Set(a.map(Number))]
}
function cropFor(box,w,h){
  const [x,y,b,c]=box
  const size=Math.min(w,h,Math.round(Math.max(b,c)*1.87))
  const left=Math.max(0,Math.min(w-size,Math.round(x+b/2-size/2)))
  const top=Math.max(0,Math.min(h-size,Math.round(y+c*.42-size/2)))
  return {left,top,width:size,height:size}
}
async function sheet(img,faces,labels,name){
  let cols=Math.min(4,Math.ceil(Math.sqrt(faces.length*1.25)),faces.length)
  if(faces.length===4)cols=2
  const rows=Math.ceil(faces.length/cols),gap=labels?10:0,sz=labels?246:side
  const cells=[]
  for(const [j,f] of faces.entries()){
    const left=gap+(j%cols)*(sz+gap),top=gap+Math.floor(j/cols)*(sz+gap)
    const crop=img().extract(f.crop).resize(sz,sz)
    if(labels){
      const tag=String(f.id).padStart(2,'0')
      const label=Buffer.from('<svg width="246" height="246" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="7" width="'+(tag.length*19+18)+'" height="39" rx="9" fill="#102137" stroke="#fff" stroke-width="2"/><text x="16" y="36" font-family="Arial, sans-serif" font-weight="bold" font-size="29" fill="#fff">'+tag+'</text></svg>')
      crop.composite([{input:label,top:0,left:0}])
    }
    cells.push({left,top,input:await crop.png().toBuffer()})
  }
  const width=(sz+gap)*cols+gap,height=(sz+gap)*rows+gap
  save(name,await sharp({create:{width,height,channels:3,background:labels?'#f1f4f8':'#cccccc'}}).composite(cells).png().toBuffer())
  return {name,cols,rows,ids:idlist(faces)}
}
async function main(){
  check(dir && ['scan','select','merge'].includes(op),'用法见 references/操作.md')
  const scan=op==='scan', state=scan?{}:get('faces.json')
  const source=scan?path.resolve(argv[0]):state.source
  const bytes=fs.readFileSync(source),sha=hash(bytes)
  check(scan||sha===state.sha,'原图有变化，重新生成宫格再选择。')
  const {data:rgb,info:{width:w,height:h}}=await read(bytes)
  const img=()=>png(rgb,w,h)
  if(scan){
    check(argv.length===1||argv.length===2,'scan 工作目录 原图 [修订框.json]')
    let boxes
    if(argv[1]) boxes=JSON.parse(fs.readFileSync(argv[1],'utf8').replace(/^\uFEFF/,''))
    else {
      const run=spawnSync(process.env.FACE_PYTHON||'python',['-X','utf8',path.join(__dirname,'detect.py'),w,h],{input:rgb,maxBuffer:16*1024*1024})
      check(run.status===0,run.error?.message||run.stderr?.toString()||'检测失败')
      boxes=JSON.parse(run.stdout)
    }
    check(Array.isArray(boxes)&&boxes.length,'没有检测到人脸。检查原图，必要时补框。')
    const faces=boxes.map(b=>{
      check(Array.isArray(b)&&b.length===4&&b.every(Number.isInteger),'无效的框')
      const [x,y,u,v]=b,x0=Math.max(x,0),y0=Math.max(y,0)
      const box=[x0,y0,Math.min(x+u,w)-x0,Math.min(y+v,h)-y0]
      check(Math.min(...box.slice(2))>0,'框超出原图')
      return {box,crop:cropFor(box,w,h)}
    }).sort((a,b)=>a.box[0]-b.box[0]||a.box[1]-b.box[1])
    faces.forEach((f,i)=>f.id=i+1)
    fs.mkdirSync(dir,{recursive:true})
    check(!fs.existsSync(file('faces.json')),'该目录已有宫格，请使用新目录。')
    let pages=[]
    for(let i=0;i<faces.length;i+=16)pages.push(await sheet(img,faces.slice(i,i+16),true,'grid-'+(pages.length+1)+'.png'))
    json('faces.json',{source,sha,w,h,faces,pages})
    console.log(JSON.stringify({count:faces.length,pages}));return
  }
  const {faces}=state, key=hash(fs.readFileSync(file('faces.json')))
  if(op==='select'){
    const [mode,...args]=argv
    check(['all','keep','only'].includes(mode),'请选择 all / keep / only')
    check(mode!=='all'||args.length===0,'全部模式不能带编号')
    const choice=mode==='all'?[]:ids(args.join(' '),faces)
    const targets=faces.filter(f=>mode==='all'||(mode==='only')===choice.includes(f.id))
    const keep=faces.filter(f=>!targets.includes(f))
    const pages=[]
    check(!fs.existsSync(file('plan.json')),'本轮已有选择，改选请复制 faces.json 到新目录。')
    for(let i=0;i<targets.length;i+=12)pages.push(await sheet(img,targets.slice(i,i+12),false,'edit-'+(pages.length+1)+'.png'))
    const plan={key,mode,edit:idlist(targets),keep:idlist(keep),pages}
    json('plan.json',plan);console.log(JSON.stringify(plan));return
  }
  const plan=get('plan.json')
  check(plan.key===key,'宫格记录已改变，不能合成。')
  check(JSON.stringify(plan.pages.flatMap(page=>page.ids))===JSON.stringify(plan.edit)
    && new Set([...plan.edit,...plan.keep]).size===faces.length
    && plan.edit.length+plan.keep.length===faces.length
    && faces.every(f=>plan.edit.includes(f.id)||plan.keep.includes(f.id)),'处理清单不完整或有重复')
  check(plan.edit.length,'无需漫画化，直接保留原片。')
  check(argv.length===plan.pages.length||argv.length===plan.pages.length+1,'按页传入全部重绘图，可追加校准 JSON')
  const adjust=argv.length>plan.pages.length?JSON.parse(fs.readFileSync(argv.pop(),'utf8').replace(/^\uFEFF/,'')):{}
  check(Object.keys(adjust).every(id=>plan.edit.includes(+id)),'只可校准选中的编号')
  const out=Buffer.from(rgb),lock=Buffer.alloc(w*h),edited=Buffer.alloc(w*h)
  for(const {id,box:[x,y,u,v]} of faces)if(plan.keep.includes(id)){
    const x0=Math.max(0,Math.floor(x-u*.10)),x1=Math.min(w,Math.ceil(x+u*1.10))
    for(let j=Math.max(0,Math.floor(y-v*.12));j<Math.min(h,Math.ceil(y+v*1.08));j++)lock.fill(1,j*w+x0,j*w+x1)
  }
  const stats={}
  for(const [p,{cols,rows,ids}] of plan.pages.entries()){
    const info=await sharp(argv[p]).metadata()
    check(Math.abs(info.width/info.height*rows/cols-1)<.06,'重绘图比例有变化，先核对宫格布局。')
    const grid=await sharp(argv[p]).removeAlpha().toColourspace('srgb').resize(cols*side,rows*side,{fit:'fill'}).raw().toBuffer()
    for(const [k,id] of ids.entries()){
      const {crop,box:[x,y,u,v]}=faces[id-1]
      const {dx=0,dy=0,scale=1,rx=.55,ry=.53,tone=1,cut=[]}=adjust[id]||{}
      check([dx,dy,scale,rx,ry,tone].every(Number.isFinite)&&scale>=.65&&scale<=1.4&&rx>0&&ry>0&&tone>0,'校准参数错误')
      const n=crop.width,sz=Math.round(n*scale)
      const tile=await png(grid,cols*side,rows*side).extract({left:k%cols*side,top:Math.floor(k/cols)*side,width:side,height:side}).resize(sz).raw().toBuffer()
      let count=0,blocked=0
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const X=crop.left+i,Y=crop.top+j,a=Y*w+X
        const r=Math.hypot((X-x-u*.5)/(u*rx),(Y-y-v*.49)/(v*ry))
        if(r>=1.08||cut.some(([l,t,b,c])=>X>=l&&Y>=t&&X<l+b&&Y<t+c))continue
        if(lock[a]){blocked++;continue}
        const sx=Math.round(i+(sz-n)/2+dx),sy=Math.round(j+(sz-n)/2+dy)
        if(sx<0||sy<0||sx>=sz||sy>=sz)continue
        const t=Math.min(1,(1.08-r)/.23),alpha=t*t*(3-2*t)
        const b=(sy*sz+sx)*3
        for(let c=0;c<3;c++)out[a*3+c]=Math.min(255,Math.round(rgb[a*3+c]*(1-alpha)+tile[b+c]*tone*alpha))
        edited[a]=1;count++
      }
      check(count>0,'目标被完全遮挡，请复核编号 '+id)
      stats[id]={count,blocked}
    }
  }
  const result=await png(out,w,h).png().toBuffer()
  const {data:back}=await read(result)
  check(back.equals(out),'输出编码不一致')
  let changes=0
  for(let i=0;i<w*h;i++){
    const j=3*i
    if(rgb[j]!==back[j]||rgb[j+1]!==back[j+1]||rgb[j+2]!==back[j+2]){
      check(!lock[i]&&edited[i],'保留区像素发生变化');changes++
    }
  }
  check(changes>0,'没有变化，请检查重绘图')
  save('result.png',result)
  console.log(JSON.stringify({w,h,changes,protectedChanges:0,stats}))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})

