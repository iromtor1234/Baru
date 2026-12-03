// ---------- 3D black hole ----------
(function(){
  const nogl=()=>document.body.classList.add('nogl');
  const canvas=document.getElementById('bg'); if(!canvas||!window.THREE){nogl();return;}
  const T=THREE,calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rd;try{rd=new T.WebGLRenderer({canvas,antialias:true});}catch(e){nogl();return;}
  rd.setPixelRatio(Math.min(devicePixelRatio,2));rd.setClearColor(0x000000,1);
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(50,1,.1,500);
  const small=innerWidth<800,ND=small?9000:20000,NS=small?1200:2600;
  const VS=`uniform float uT,uB,uPx,uFlip,uDim;attribute float aS;varying vec3 vC;varying float vA;
vec3 ramp(float t){vec3 h=vec3(1.,.93,.78),m=vec3(1.,.5,.12),c=vec3(.55,.1,.03);return mix(mix(h,m,smoothstep(0.,.4,t)),c,smoothstep(.35,1.,t));}
void main(){
  float r=position.x,a=position.y+uT*1.3/(r*sqrt(r)),y=position.z;
  vec3 p=vec3(cos(a)*r,y,sin(a)*r);
  float dop=dot(vec3(-sin(a),0.,cos(a)),normalize(cameraPosition-p));
  vec4 mv=modelViewMatrix*vec4(p,1.);
  vec4 c=viewMatrix*vec4(0.,0.,0.,1.);
  vec2 d=mv.xy-c.xy; if(uFlip>.5) d=-d;
  float rho=length(d)+.001;
  float behind=smoothstep(0.,2.,c.z-mv.z);
  mv.xy=c.xy+d+d/rho*behind*.85/max(rho,.7);
  gl_Position=projectionMatrix*mv;
  float t=clamp((r-1.7)/5.8,0.,1.);
  vC=ramp(t)*max(.2,.7+.9*dop)*(1.+uB*.8)*uDim;
  vA=smoothstep(1.7,2.1,r)*(1.-.4*t);
  if(uFlip>.5) vA*=behind;
  gl_PointSize=aS*uPx*(19./-mv.z);
}`;
  const FS=`varying vec3 vC;varying float vA;
void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(vC,vA*(1.-d));}`;
  const RVS=`varying vec2 vP;void main(){vP=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
  const RFS=`uniform float uB;varying vec2 vP;
void main(){float r=length(vP);float a=(r-1.13)/.06,b=(r-1.35)/.4;float g=exp(-a*a)*1.5+exp(-b*b)*.3;gl_FragColor=vec4(vec3(1.,.82,.55)*(1.+uB*.6),g);}`;
  const U={uT:{value:0},uB:{value:0},uPx:{value:rd.getPixelRatio()}};
  const mk=(flip,dim)=>new T.ShaderMaterial({uniforms:{uT:U.uT,uB:U.uB,uPx:U.uPx,uFlip:{value:flip},uDim:{value:dim}},vertexShader:VS,fragmentShader:FS,transparent:true,depthWrite:false,blending:T.AdditiveBlending});
  // accretion disk: each particle stores (radius, start angle, height); the GPU orbits it
  const pos=new Float32Array(ND*3),sz=new Float32Array(ND);
  for(let i=0;i<ND;i++){const r=1.7+Math.pow(Math.random(),1.7)*5.8;
    pos[i*3]=r;pos[i*3+1]=Math.random()*6.2832;pos[i*3+2]=(Math.random()+Math.random()+Math.random()-1.5)*.09*r;sz[i]=1+Math.random()*2;}
  const dg=new T.BufferGeometry();dg.setAttribute('position',new T.BufferAttribute(pos,3));dg.setAttribute('aS',new T.BufferAttribute(sz,1));
  const disk=new T.Points(dg,mk(0,1)),lens=new T.Points(dg,mk(1,.5));disk.frustumCulled=lens.frustumCulled=false;
  // stars
  const sp=new Float32Array(NS*3);
  for(let i=0;i<NS;i++){const u=Math.random()*2-1,th=Math.random()*6.2832,q=Math.sqrt(1-u*u),R=150+Math.random()*150;sp.set([R*q*Math.cos(th),R*u,R*q*Math.sin(th)],i*3);}
  const sg=new T.BufferGeometry();sg.setAttribute('position',new T.BufferAttribute(sp,3));
  const stars=new T.Points(sg,new T.PointsMaterial({color:0xcfd8ff,size:1.6,sizeAttenuation:false,transparent:true,opacity:.85,depthWrite:false}));
  // event horizon + photon ring
  const hole=new T.Mesh(new T.SphereGeometry(1,48,32),new T.MeshBasicMaterial({color:0x000000}));
  const ring=new T.Mesh(new T.RingGeometry(1.02,2.4,128,1),new T.ShaderMaterial({uniforms:{uB:U.uB},vertexShader:RVS,fragmentShader:RFS,transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending}));
  scene.add(stars,hole,ring,disk,lens);

  let mx=0,my=0,sx=0,sy=0,speed=1,target=1,pulse=0,tt=0,tx=0,ty=0,D=17,last=performance.now();
  addEventListener('pointermove',e=>{mx=e.clientX/innerWidth-.5;my=.5-e.clientY/innerHeight});
  window.bgBoost=v=>{target=v};window.bgPulse=()=>{pulse=1};
  function rs(){const w=innerWidth,h=innerHeight,asp=w/h,wide=w>800&&asp>1.1;
    rd.setSize(w,h,false);cam.aspect=asp;cam.updateProjectionMatrix();
    tx=wide?-.38*7.9*asp:0;ty=wide?0:-3.4;D=wide?17:21;}
  addEventListener('resize',rs);rs();
  (function loop(now){requestAnimationFrame(loop);
    const dt=Math.min((now-last)/1000,.05);last=now;
    speed+=(target-speed)*.05;pulse*=.94;
    U.uT.value+=dt*(calm?.1:speed+pulse*6)*.8;tt+=calm?0:dt;
    U.uB.value=Math.min(1,(speed-1)/4+pulse*.6);
    sx+=(mx-sx)*.04;sy+=(my-sy)*.04;
    const az=Math.sin(tt*.12)*.25+sx*.5,el=.24+sy*.25;
    cam.position.set(tx+D*Math.sin(az)*Math.cos(el),ty+D*Math.sin(el),D*Math.cos(az)*Math.cos(el));
    cam.lookAt(tx,ty,0);ring.quaternion.copy(cam.quaternion);stars.rotation.y+=dt*.01;
    rd.render(scene,cam);})(performance.now());
})();

