import * as THREE from './vendor/three/three.module.min.js';

// Local Three.js r181.2. FEN remains the only source of position truth.
const root = document.querySelector('[data-hero-board]');
function start(){
  if(document.hidden)return;
  document.removeEventListener('visibilitychange',start);
  if(root){try{init(root);}catch(_){
  const mount=root.closest('.studio-board-mount');
  mount?.classList.remove('board-3d-ready');
  mount?.querySelectorAll('.board-3d-canvas').forEach(canvas=>canvas.remove());
  root.dataset.rendererStatus='fallback-init';
  }}
}
if(document.hidden)document.addEventListener('visibilitychange',start);else start();
// Bake only local transforms. Material identity and both shadow flags stay distinct.
// Retaining indices avoids expanding the carved surfaces into duplicate vertices.
function batchMeshes(group) {
  group.updateMatrixWorld(true);
  const inverse=group.matrixWorld.clone().invert(),batches=new Map();
  group.traverse(object=>{
    if(!object.isMesh)return;
    const key=`${object.material.uuid}:${object.castShadow}:${object.receiveShadow}`;
    if(!batches.has(key))batches.set(key,{material:object.material,castShadow:object.castShadow,receiveShadow:object.receiveShadow,parts:[]});
    const geometry=object.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse,object.matrixWorld));
    batches.get(key).parts.push(geometry);
  });
  group.clear();
  for(const batch of batches.values()){
    const vertexCount=batch.parts.reduce((count,part)=>count+part.attributes.position.count,0);
    const indexCount=batch.parts.reduce((count,part)=>count+(part.index?.count??part.attributes.position.count),0);
    const geometry=new THREE.BufferGeometry();
    for(const [name,size] of [['position',3],['normal',3],['uv',2]]){
      const values=new Float32Array(vertexCount*size);let offset=0;
      for(const part of batch.parts){const attribute=part.getAttribute(name);values.set(attribute.array,offset);offset+=attribute.array.length;}
      geometry.setAttribute(name,new THREE.BufferAttribute(values,size));
    }
    const indices=vertexCount>65535?new Uint32Array(indexCount):new Uint16Array(indexCount);
    let vertexOffset=0,indexOffset=0;
    for(const part of batch.parts){
      const count=part.index?.count??part.attributes.position.count;
      for(let i=0;i<count;i++)indices[indexOffset++]=vertexOffset+(part.index?part.index.getX(i):i);
      vertexOffset+=part.attributes.position.count;
      part.dispose();
    }
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    const merged=new THREE.Mesh(geometry,batch.material);
    merged.castShadow=batch.castShadow;merged.receiveShadow=batch.receiveShadow;
    group.add(merged);
  }
  return group;
}
function init(board) {
  const mount = board.closest('.studio-board-mount');
  if (!mount) return;
  mount.classList.remove('board-3d-ready');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'low-power'}); }
  catch (_) { board.dataset.rendererStatus='fallback-unavailable';return; }
  const canvas=renderer.domElement;
  canvas.className='board-3d-canvas'; canvas.setAttribute('aria-hidden','true');
  mount.append(canvas);
  let gpuFailed=false,verifiedPixels=false,compiled=false,firstFence=null,fenceRaf=0;
  function clearFence(){cancelAnimationFrame(fenceRaf);fenceRaf=0;if(firstFence){renderer.getContext().deleteSync(firstFence);firstFence=null;}}
  const showFallback=reason=>{gpuFailed=true;clearFence();mount.classList.remove('board-3d-ready');canvas.hidden=true;board.dataset.rendererStatus=reason;};
  // Install before PMREM/shader work: failures during initialization must keep DOM visible.
  canvas.addEventListener('webglcontextlost',()=>showFallback('fallback-context'));
  renderer.debug.onShaderError=()=>showFallback('fallback-shader');
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.04;
  renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.VSMShadowMap;
  // Camera-only motion reuses light-space shadows. Piece motion invalidates explicitly.
  renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
  const scene=new THREE.Scene();
  const camera=new THREE.OrthographicCamera(-5.45,5.45,5.45,-5.45,.1,80);
  camera.position.set(.55,14,9.6); camera.lookAt(0,.12,0);
  scene.add(new THREE.HemisphereLight(0xffebce,0x273e34,.72));
  const key=new THREE.DirectionalLight(0xffd9a2,2.7);
  key.position.set(-5,11,5); key.castShadow=true;
  key.shadow.mapSize.set(512,512); Object.assign(key.shadow.camera,{left:-6,right:6,top:6,bottom:-6,near:.1,far:30});
  key.shadow.bias=-.00025; key.shadow.normalBias=.025; key.shadow.radius=6; key.shadow.blurSamples=16; scene.add(key);
  const rim=new THREE.DirectionalLight(0xc4dddf,1.45);rim.position.set(6,6,-5);scene.add(rim);
  const fill=new THREE.DirectionalLight(0xffe4bf,.5);fill.position.set(0,3,9);scene.add(fill);
  // Local studio reflection environment: large softboxes, no HDR/network request.
  const studio=new THREE.Scene();studio.background=new THREE.Color(0x333b35);
  const panels=[];for(const [x,y,z,w,h,intensity] of [[-5,7,3,5,8,3],[6,5,-3,3,7,2],[0,9,0,7,5,2]]){const material=new THREE.MeshBasicMaterial({color:new THREE.Color(intensity,intensity,intensity),side:THREE.DoubleSide});const panel=new THREE.Mesh(new THREE.PlaneGeometry(w,h),material);panel.position.set(x,y,z);panel.lookAt(0,0,0);studio.add(panel);panels.push(panel);}
  const pmrem=new THREE.PMREMGenerator(renderer);const studioMap=pmrem.fromScene(studio,0,.1,40,{size:64});scene.environment=studioMap.texture;scene.environmentIntensity=.8;pmrem.dispose();for(const panel of panels){panel.geometry.dispose();panel.material.dispose();}
  const contactCanvas=document.createElement('canvas');contactCanvas.width=contactCanvas.height=64;const contactCtx=contactCanvas.getContext('2d');const gradient=contactCtx.createRadialGradient(32,32,7,32,32,32);gradient.addColorStop(0,'rgba(35,23,13,.42)');gradient.addColorStop(.55,'rgba(35,23,13,.20)');gradient.addColorStop(1,'rgba(35,23,13,0)');contactCtx.fillStyle=gradient;contactCtx.fillRect(0,0,64,64);const contactTexture=new THREE.CanvasTexture(contactCanvas);const contactMaterial=new THREE.MeshBasicMaterial({map:contactTexture,transparent:true,depthWrite:false});
  const mat=(color,roughness=.3)=>new THREE.MeshPhysicalMaterial({color,roughness,metalness:.03,clearcoat:.17,clearcoatRoughness:.38});
  function grain(light) {
    const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d');
    ctx.fillStyle=light?'#bfa886':'#382a20';ctx.fillRect(0,0,256,256);
    let seed=37;const rnd=()=>((seed=(seed*16807)%2147483647)/2147483647);
    for(let i=0;i<170;i++){ctx.strokeStyle=`rgba(${light?'108,72,35':'24,9,3'},${.02+rnd()*.045})`;ctx.lineWidth=.2+rnd()*.7;ctx.beginPath();let y=rnd()*256;ctx.moveTo(0,y);ctx.bezierCurveTo(90,y+rnd()*12,180,y-rnd()*12,256,y+rnd()*7);ctx.stroke();}
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
  }
  const walnutTexture=grain(false),mapleTexture=grain(true);
  const walnut=new THREE.MeshPhysicalMaterial({map:walnutTexture,bumpMap:walnutTexture,bumpScale:.012,roughness:.38,clearcoat:.22,clearcoatRoughness:.32});
  const maple=new THREE.MeshStandardMaterial({map:mapleTexture,bumpMap:mapleTexture,bumpScale:.006,roughness:.48});
  const ivory=mat(0xead8b7,.39), ebony=mat(0x302e28,.34), brass=mat(0xb69b62,.3);
  brass.metalness=.78;brass.roughness=.27;ebony.clearcoat=.23;ebony.envMapIntensity=1.35;ivory.envMapIntensity=1.05;
  const base=new THREE.Group();scene.add(base);
  function mesh(g,m,parent,x=0,y=0,z=0){const a=new THREE.Mesh(g,m);a.position.set(x,y,z);a.castShadow=true;a.receiveShadow=true;parent.add(a);return a;}
  // Layered bevels, narrow brass inlay and substantial solid walnut frame.
  const frameShape=new THREE.Shape();frameShape.moveTo(-4.42,-4.42);frameShape.lineTo(4.42,-4.42);frameShape.lineTo(4.42,4.42);frameShape.lineTo(-4.42,4.42);frameShape.closePath();
  const frameGeometry=new THREE.ExtrudeGeometry(frameShape,{depth:.34,bevelEnabled:true,bevelSize:.07,bevelThickness:.065,bevelSegments:4,steps:1});
  const frame=mesh(frameGeometry,walnut,base,0,-.035,0);frame.rotation.x=Math.PI/2;
  for(const z of [-4.25,4.25])mesh(new THREE.BoxGeometry(8.52,.01,.018),brass,base,0,.035,z);
  for(const x of [-4.25,4.25])mesh(new THREE.BoxGeometry(.018,.01,8.52),brass,base,x,.035,0);
  const tiles=new THREE.Group();base.add(tiles);
  for(let rank=0;rank<8;rank++)for(let file=0;file<8;file++){
    const tile=new THREE.BoxGeometry(.998,.045,.998),uv=tile.attributes.uv;
    // Each square samples a different region of the veneer, avoiding cloned stripes.
    for(let i=0;i<uv.count;i++)uv.setXY(i,(file+uv.getX(i))/8,(rank+uv.getY(i))/8);
    mesh(tile,(rank+file)%2?walnut:maple,tiles,file-3.5,.055,rank-3.5);
  }
  batchMeshes(tiles);
  const shadow=mesh(new THREE.PlaneGeometry(40,40),new THREE.ShadowMaterial({opacity:.34}),scene,0,-.49,0);shadow.rotation.x=-Math.PI/2;shadow.castShadow=false;
  // Coordinates are a physical edge inlay, white faces the viewer.
  function label(text,x,z){const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d');ctx.fillStyle='#e6cf9f';ctx.font='28px Georgia';ctx.textAlign='center';ctx.fillText(text,32,43);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;const m=new THREE.MeshBasicMaterial({map:t,transparent:true,depthWrite:false});const o=mesh(new THREE.PlaneGeometry(.23,.23),m,base,x,.045,z);o.rotation.x=-Math.PI/2;o.castShadow=false;}
  for(let i=0;i<8;i++){label('abcdefgh'[i],i-3.5,4.22);label(String(8-i),-4.23,i-3.5);}
  const lathe=(profile)=>new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),40);
  const foot=[[0,0],[.27,0],[.33,.035],[.34,.08],[.32,.14],[.27,.19],[.24,.22],[.24,.26],[.2,.3]];
  const shapes={
    p:[...foot,[.15,.36],[.105,.57],[.13,.64],[.19,.67],[.21,.73],[.19,.84],[.11,.91],[0,.94]],
    r:[...foot,[.18,.36],[.16,.73],[.22,.8],[.25,.84],[.25,.94],[.28,.98],[.28,1.06],[0,1.06]],
    n:[...foot,[.17,.37],[.18,.49],[.23,.54],[0,.55]],
    b:[...foot,[.17,.37],[.10,.78],[.17,.84],[.21,.88],[.17,.95],[.14,.98],[.20,1.12],[.17,1.25],[.065,1.39],[0,1.43]],
    q:[...foot,[.17,.38],[.11,.89],[.19,.98],[.24,1.02],[.19,1.1],[.24,1.34],[.15,1.39],[0,1.42]],
    k:[...foot,[.18,.4],[.12,.91],[.2,1.01],[.24,1.06],[.18,1.16],[.18,1.34],[0,1.4]]
  };
  const ivoryCut=mat(0x9f8664),ebonyCut=mat(0x0d0b09),ivoryEye=mat(0x493b29),ebonyEye=mat(0xa29377);
  const geometries=Object.fromEntries(Object.entries(shapes).map(([k,p])=>[k,lathe(p)]));
  function buildPiece(symbol){const g=new THREE.Group(),white=symbol===symbol.toUpperCase(),m=white?ivory:ebony,type=symbol.toLowerCase();mesh(geometries[type],m,g);if(!white)mesh(new THREE.CylinderGeometry(.315,.315,.012,40),brass,g,0,.066,0);const contact=mesh(new THREE.PlaneGeometry(.9,.9),contactMaterial,g,0,-.012,0);contact.rotation.x=-Math.PI/2;contact.castShadow=false;contact.receiveShadow=false;
    if(type==='r')for(let i=0;i<6;i++){
      const a=i*Math.PI/3,shape=new THREE.Shape(),start=a-.34,end=a+.34;
      shape.absarc(0,0,.26,start,end,false);shape.absarc(0,0,.193,end,start,true);shape.closePath();
      const crown=mesh(new THREE.ExtrudeGeometry(shape,{depth:.10,bevelEnabled:true,bevelSize:.010,bevelThickness:.012,bevelSegments:3,curveSegments:12}),m,g,0,1.16,0);crown.rotation.x=Math.PI/2;
    }
    if(type==='q'){for(let i=0;i<8;i++){const a=i*Math.PI/4,x=Math.sin(a)*.21,z=Math.cos(a)*.21;mesh(new THREE.ConeGeometry(.035,.12,12),m,g,x,1.37,z);mesh(new THREE.SphereGeometry(.026,12,8),m,g,x,1.435,z);}mesh(new THREE.SphereGeometry(.073,20,14),m,g,0,1.47,0);}
    if(type==='k'){mesh(new THREE.BoxGeometry(.095,.34,.09),m,g,0,1.52,0);mesh(new THREE.BoxGeometry(.3,.085,.09),m,g,0,1.58,0);}
    if(type==='b'){const slit=mesh(new THREE.BoxGeometry(.022,.23,.28),white?ivoryCut:ebonyCut,g,.035,1.23,0);slit.rotation.z=-.38;}
    if(type==='n'){
      // Curved neck plus sculpted cheek/muzzle volumes; no flat shield-shaped head.
      const horse=new THREE.Group();horse.rotation.y=white?.15:Math.PI+.15;g.add(horse);
      const s=new THREE.Shape();s.moveTo(-.24,.51);
      s.bezierCurveTo(-.25,.74,-.23,1.08,-.09,1.26);
      s.bezierCurveTo(-.02,1.35,.1,1.29,.17,1.21);
      s.bezierCurveTo(.24,1.14,.37,1.11,.39,1.02);
      s.bezierCurveTo(.4,.94,.34,.91,.26,.95);
      s.lineTo(.13,1);s.bezierCurveTo(.05,.91,.09,.71,.23,.55);s.closePath();
      mesh(new THREE.ExtrudeGeometry(s,{depth:.15,bevelEnabled:true,bevelSize:.065,bevelThickness:.085,bevelSegments:6,curveSegments:20,steps:1}),m,horse,0,0,-.075);
      // Fine carved mane flutes follow the back of the neck instead of a polygonal plate.
      for(let i=0;i<6;i++){
        const y=.72+i*.08,x=-.205+Math.max(0,i-2)*.018;
        const flute=mesh(new THREE.SphereGeometry(1,12,10),m,horse,x,y,0);flute.scale.set(.035,.045,.172);
      }
      const cheek=mesh(new THREE.SphereGeometry(1,24,18),m,horse,.06,1.15,0);cheek.scale.set(.18,.21,.19);cheek.rotation.z=-.32;
      const muzzle=mesh(new THREE.SphereGeometry(1,24,18),m,horse,.26,1.065,0);muzzle.scale.set(.19,.115,.145);muzzle.rotation.z=-.36;
      for(const side of [-1,1]){
        const ear=mesh(new THREE.ConeGeometry(.045,.17,20),m,horse,-.035,1.385,side*.095);ear.rotation.z=.22;
        const eye=mesh(new THREE.SphereGeometry(.022,16,10),white?ivoryEye:ebonyEye,horse,.12,1.20,side*.182);eye.castShadow=false;
        const nostril=mesh(new THREE.SphereGeometry(.016,12,8),white?ivoryCut:ebonyCut,horse,.37,1.065,side*.106);nostril.castShadow=false;
      }
    }

    return batchMeshes(g);
  }
  const models=Object.fromEntries([..."prnbqkPRNBQK"].map(symbol=>[symbol,buildPiece(symbol)]));
  const piece=symbol=>models[symbol].clone(true);
  const pieces=new THREE.Group();scene.add(pieces);const marks=new THREE.Group();scene.add(marks);
  const square=(s)=>new THREE.Vector3(s.charCodeAt(0)-100.5,.1,3.5-(Number(s[1])-1));
  function clear(group,dispose=false){while(group.children.length){const o=group.children.pop();o.parent=null;if(dispose)o.traverse(n=>{n.geometry?.dispose();if(n.material) n.material.dispose();});}}
  let visible=true,raf=0,paintRaf=0,failed=false,first=true,lastFen='',lastSignature='',animation=null,moving=[];
  function stop(){cancelAnimationFrame(raf);if(moving.length)renderer.shadowMap.needsUpdate=true;for(const a of moving)a.o.position.copy(a.end);moving=[];animation=null;render();}
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer=matchMedia('(pointer: fine)');
  let decorativeMotion=document.documentElement.dataset.decorativeMotion!=='off',sceneProgress=0,pointerX=0,pointerY=0,cameraRaf=0,introPlayed=false;
  const canDecorate=()=>verifiedPixels&&decorativeMotion&&!reduced.matches&&!document.hidden&&visible&&!failed;
  const cameraTarget=()=>!verifiedPixels||!decorativeMotion||reduced.matches?new THREE.Vector3(.55,14,9.6):new THREE.Vector3(.55+sceneProgress*.45+pointerX*.4,14-sceneProgress*.7+pointerY*.3,9.6+sceneProgress*.5+pointerY*.4);
  function settleCamera(){cancelAnimationFrame(cameraRaf);cameraRaf=0;camera.position.copy(cameraTarget());camera.zoom=1;camera.lookAt(0,.12,0);camera.updateProjectionMatrix();render();}
  function tweenCamera(){
    if(!canDecorate()||!lastFen){settleCamera();return;}
    cancelAnimationFrame(cameraRaf);
    const from=camera.position.clone(),to=cameraTarget();
    const zoomFrom=camera.zoom,start=performance.now(),duration=480;
    const step=()=>{if(!canDecorate()){settleCamera();return;}const t=Math.min(1,(performance.now()-start)/duration),ease=1-Math.pow(1-t,3);camera.position.lerpVectors(from,to,ease);camera.zoom=zoomFrom+(1-zoomFrom)*ease;camera.lookAt(0,.12,0);camera.updateProjectionMatrix();render();if(t<1)cameraRaf=requestAnimationFrame(step);else cameraRaf=0;};cameraRaf=requestAnimationFrame(step);
  }
  // The verified first frame matches the poster; only subsequent user motion moves it.
  function beginReveal(){if(verifiedPixels&&!introPlayed&&lastFen&&visible)introPlayed=true;}
  mount.addEventListener('pointermove',e=>{if(!finePointer.matches||!canDecorate())return;const rect=mount.getBoundingClientRect();pointerX=Math.max(-1,Math.min(1,((e.clientX-rect.left)/rect.width-.5)*2));pointerY=Math.max(-1,Math.min(1,((e.clientY-rect.top)/rect.height-.5)*2));tweenCamera();},{passive:true});
  mount.addEventListener('pointerleave',()=>{pointerX=pointerY=0;if(canDecorate())tweenCamera();});
  document.addEventListener('neurochess:scene',e=>{const progress=Number(e.detail?.progress);if(!Number.isFinite(progress))return;const next=Math.max(0,Math.min(1,progress));if(Math.abs(next-sceneProgress)<.0002)return;sceneProgress=next;if(canDecorate())tweenCamera();});
  document.addEventListener('neurochess:motion',e=>{decorativeMotion=e.detail?.enabled!==false;if(!decorativeMotion){pointerX=pointerY=0;settleCamera();}else if(canDecorate())tweenCamera();});

  // All event and animation producers converge here. At most one color pass per frame.
  function verifyFirstFrame(gl,signature,width,height){
    try{
    if(gpuFailed||gl.isContextLost()){showFallback('fallback-context');return;}
    if(document.hidden||!visible){clearFence();return;}
    const status=gl.clientWaitSync(firstFence,0,0);
    if(status===gl.TIMEOUT_EXPIRED){fenceRaf=requestAnimationFrame(()=>verifyFirstFrame(gl,signature,width,height));return;}
    clearFence();
    if(status===gl.WAIT_FAILED){showFallback('fallback-sync');return;}
    // A click/resize while the GPU was working must not reveal an outdated frame.
    if(signature!==lastSignature||width!==canvas.width||height!==canvas.height){render();return;}
    const pixel=new Uint8Array(4);
    gl.readPixels(Math.floor(width/2),Math.floor(height/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    if(pixel[3]===0){showFallback('fallback-empty');return;}
    canvas.dataset.firstDrawCalls=canvas.dataset.drawCalls;
    canvas.dataset.firstTriangles=canvas.dataset.triangles;
    verifiedPixels=true;
    mount.classList.add('board-3d-ready');board.dataset.rendererStatus='ready';
    beginReveal();
    }catch(_){showFallback('fallback-readback');}
  }
  function render(){
    if(gpuFailed){failed=true;cancelAnimationFrame(raf);cancelAnimationFrame(cameraRaf);cancelAnimationFrame(paintRaf);paintRaf=0;return;}
    if(failed||!visible||document.hidden||!lastFen){cancelAnimationFrame(paintRaf);paintRaf=0;return;}
    if(!compiled||paintRaf||firstFence)return;
    paintRaf=requestAnimationFrame(()=>{
      paintRaf=0;
      if(failed||!visible||document.hidden||!lastFen)return;
      try{
        const gl=renderer.getContext();
        if(gl.isContextLost()){showFallback('fallback-context');return;}
        renderer.render(scene,camera);
        canvas.dataset.drawCalls=String(renderer.info.render.calls);
        canvas.dataset.triangles=String(renderer.info.render.triangles);
        if(gpuFailed||gl.isContextLost()){showFallback('fallback-context');return;}
        if(!verifiedPixels){
          // Poll GPU completion without synchronously blocking the UI on readPixels.
          firstFence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
          if(!firstFence){showFallback('fallback-sync');return;}
          gl.flush();
          const signature=lastSignature,width=canvas.width,height=canvas.height;
          fenceRaf=requestAnimationFrame(()=>verifyFirstFrame(gl,signature,width,height));
          return;
        }
        mount.classList.add('board-3d-ready');board.dataset.rendererStatus='ready';
      }
      catch(_){failed=true;cancelAnimationFrame(raf);cancelAnimationFrame(cameraRaf);showFallback('fallback-render');}
    });
  }

  function arrow(from,to,color){const a=square(from),b=square(to);a.y=b.y=.105;const dir=b.clone().sub(a).normalize(),len=a.distanceTo(b);const g=new THREE.Group();const m=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.83,depthWrite:false});const shape=new THREE.Shape();shape.moveTo(-.045,0);shape.lineTo(.045,0);shape.lineTo(.045,len-.24);shape.lineTo(.17,len-.24);shape.lineTo(0,len);shape.lineTo(-.17,len-.24);shape.lineTo(-.045,len-.24);shape.closePath();const o=mesh(new THREE.ShapeGeometry(shape),m,g);o.rotation.x=-Math.PI/2;g.position.copy(a);g.rotation.y=Math.atan2(-dir.x,-dir.z);marks.add(g);}
  function update(detail={}){
    const fen=detail.fen||board.dataset.fen;if(!fen)return;
    const state=detail.state||board.dataset.state||'base';
    let last=detail.lastMove;try{last??=JSON.parse(board.dataset.lastMove||'[]');}catch(_){last=[];}
    const signature=JSON.stringify([fen,state,last]);if(signature===lastSignature)return;
    const rows=fen.split(' ')[0].split('/');if(rows.length!==8||rows.some(r=>[...r].reduce((n,c)=>n+(/[1-8]/.test(c)?+c:1),0)!==8)||/[^prnbqkPRNBQK1-8/]/.test(fen.split(' ')[0]))return;
    stop();lastSignature=signature;const old=new Map(pieces.children.map(o=>[o.userData.square,o]));clear(pieces);clear(marks,true);
    const entering=[];
    rows.forEach((row,r)=>{let f=0;for(const symbol of row){if(/[1-8]/.test(symbol)){f+=+symbol;continue;}const sq='abcdefgh'[f]+(8-r),o=piece(symbol);o.position.copy(square(sq));o.userData={square:sq,symbol};pieces.add(o);if(!first&&fen!==lastFen&&Array.isArray(last)&&last.length===2&&sq===last[1]&&old.get(last[0])?.userData.symbol===symbol){const start=square(last[0]),end=o.position.clone();entering.push({o,start,end});}f++;}});
    if(Array.isArray(last))last.filter(s=>/^[a-h][1-8]$/.test(s)).forEach(s=>{const p=square(s);const o=mesh(new THREE.PlaneGeometry(.98,.98),new THREE.MeshBasicMaterial({color:0xc8a44f,transparent:true,opacity:.25,depthWrite:false}),marks,p.x,.082,p.z);o.rotation.x=-Math.PI/2;o.castShadow=false;});
    if(state==='played')arrow('h5','f7',0xe49a6b);else if(state==='mate')arrow('c4','f7',0xe49a6b);else if(state==='better')arrow('g6','h5',0x7fb692);
    renderer.shadowMap.needsUpdate=true;first=false;lastFen=fen;canvas.dataset.fen=fen;canvas.dataset.pieces=String(pieces.children.length);canvas.dataset.state=state;canvas.dataset.arrow=state==='played'?'h5:f7':state==='mate'?'c4:f7':state==='better'?'g6:h5':'';moving=entering;
    if(verifiedPixels&&entering.length&&detail.animate!==false&&!reduced.matches&&visible&&!document.hidden){const start=performance.now();animation=()=>{const t=Math.min(1,(performance.now()-start)/420),e=1-Math.pow(1-t,3);for(const a of entering){a.o.position.lerpVectors(a.start,a.end,e);a.o.position.y+=Math.sin(Math.PI*t)*.23;}renderer.shadowMap.needsUpdate=true;render();if(t<1&&visible)raf=requestAnimationFrame(animation);else {animation=null;moving=[];}};animation();}else {moving=[];render();}
  }
  function resize(){const width=mount.clientWidth,height=mount.clientHeight;if(!width||!height||failed)return;const ratio=width/height,extent=5.15;camera.left=-extent;camera.right=extent;camera.top=extent/ratio;camera.bottom=-camera.top;camera.updateProjectionMatrix();renderer.setSize(width,height,false);render();}
  const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(mount);
  const visibility=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(!visible){stop();settleCamera();}else {update();settleCamera();beginReveal();}},{rootMargin:'60px'});visibility.observe(mount);
  board.addEventListener('neurochess:position',e=>update(e.detail));
  board.addEventListener('neurochess:stop',()=>{stop();settleCamera();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();settleCamera();}else {settleCamera();beginReveal();}});
  reduced.addEventListener('change',()=>{if(reduced.matches){stop();pointerX=pointerY=0;settleCamera();}});
  const attrObserver=new MutationObserver(()=>update());attrObserver.observe(board,{attributes:true,attributeFilter:['data-fen','data-state','data-last-move']});
  // A lost GPU context returns to the working DOM board for the rest of this visit.
  // Do not automatically restore stale PMREM render targets or loop GPU retries.
  canvas.addEventListener('webglcontextlost',()=>{failed=true;cancelAnimationFrame(raf);cancelAnimationFrame(cameraRaf);cancelAnimationFrame(paintRaf);paintRaf=0;mount.classList.remove('board-3d-ready');canvas.hidden=true;});
  resize();update();
  // Lights, environment and pieces are configured before parallel shader compilation.
  renderer.compileAsync(scene,camera).then(()=>{
    if(gpuFailed||failed)return;
    compiled=true;render();
  }).catch(()=>showFallback('fallback-shader'));
}
