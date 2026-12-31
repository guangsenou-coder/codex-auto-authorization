'use strict';
const window=self,document={createElement(k){if(k!=='canvas')throw Error('Unexpected artwork resource');return new OffscreenCanvas(1,1)}};
window.TideAssets=Object.create(null);window.TideScenes={};window.TideCloseScenes={};
let stage,drawing;
self.onmessage=e=>{
 const {width,height,payload,key,mode,assets}=e.data;
 try{
   if(key){
    for(const [k,bmp]of assets){
      bmp.naturalWidth=bmp.width;bmp.naturalHeight=bmp.height;
      window.TideAssets[k]=bmp
    }
    stage=new OffscreenCanvas(width,height);
    drawing=(mode==='wide'?window.TideScenes:window.TideCloseScenes)[key](stage)
   }
   if(stage.width!==width)stage.width=width;if(stage.height!==height)stage.height=height;
   drawing.render(payload);const image=stage.transferToImageBitmap();postMessage({image},[image])
 }catch(err){postMessage({error:String(err.message).slice(0,90)})}
};


;/* Moonlit cherry | Full-height panorama, upright camera.
   bloomPlate holds the underpaint and the original foreground on two
   transparent shelves. The two shelves share the source's pixel coordinates.
   No interface pixels are used in the crop or the branch textures. */
;(()=>{
'use strict'
const scenes=window.TideScenes=window.TideScenes||{}
scenes.bloom=canvas=>{
  const src=window.TideAssets.bloom, matte=window.TideAssets.bloomPlate, pano=window.TideAssets.bloomWide
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true})
  if(!gl||!src||!matte||!pano) throw Error('Moonlit cherry requires WebGL2, bloom, bloomPlate and bloomWide')
  const {sin,cos,PI,atan2,hypot,exp,min,max}=Math
  const clamp=(x,a=0,b=1)=>min(b,max(a,x))
  const C=1,S=0,px=360,py=1298
  const W=4624,H=2360,X=-1840,Y=118,shelf=724,tall=1280
  let ended=false
  const buffers=[],textures=[],arrays=[]
  const scratch=document.createElement('canvas')
  scratch.width=W;scratch.height=H
  const film=scratch.getContext('2d',{alpha:true})
  function upload(){
    const tex=gl.createTexture()
    textures.push(tex)
    gl.bindTexture(gl.TEXTURE_2D,tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,scratch)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.generateMipmap(gl.TEXTURE_2D)
    return tex
  }
  // The new side plate has the same vertical scale as the reference.
  // Composite the undegraded central branches and both moving sprays
  // in the unrotated coordinate system of the original image.
  film.drawImage(pano,0,0,W,H)
  {
    const center=document.createElement('canvas')
    center.width=1132;center.height=2360
    const c=center.getContext('2d')
    c.drawImage(src,76,118,1132,2360,0,0,1132,2360)
    c.drawImage(matte,0,0,1128,tall,2,shelf-Y,1128,tall)
    c.globalCompositeOperation='destination-in'
    const gate=c.createLinearGradient(0,0,1132,0)
    for(const [n,a] of [[0,0],[.13,0],[.29,.58],[.64,.57],[.79,.28],[.87,0],[1,0]])gate.addColorStop(n,'rgba(0,0,0,'+a+')')
    c.fillStyle=gate;c.fillRect(0,0,1132,2360)
    film.drawImage(center,76-X,0)
    center.width=center.height=1
  }
  const bg=upload()
  scratch.width=1128;scratch.height=tall
  film.drawImage(matte,1128,0,1128,tall,0,0,1128,tall)
  film.globalCompositeOperation='destination-in'
  const edge=film.createLinearGradient(0,0,1128,0)
  edge.addColorStop(0,'#0000');edge.addColorStop(.024,'#0004')
  edge.addColorStop(.078,'#000');edge.addColorStop(1,'#000')
  film.fillStyle=edge;film.fillRect(0,0,1128,tall)
  const branch=upload()
  scratch.width=scratch.height=1
  const vert=`#version 300 es
  precision highp float;
  layout(location=0) in vec2 rest;
  uniform vec4 view;
  uniform vec4 frame;
  uniform vec4 bend;
  uniform vec4 crown;
  uniform vec4 leaf;
  uniform vec2 camera;
  uniform highp int layer;
  out vec2 uv;
  out vec2 location;
  out vec2 screen;
  out float lightShift;
  vec2 hinge(vec2 p,vec2 origin,float a){
    vec2 r=p-origin;
    float s=sin(a),c=cos(a)-1.;
    return vec2(c*r.x-s*r.y,s*r.x+c*r.y);
  }
  void main(){
    vec2 p=rest;
    // Each flowering spur shares its parent hinge, then bends about its
    // own point of attachment. Stiff wood at the fork stays at rest.
    float push=0.;
    if(layer==1){
      float spur=(1.-smoothstep(1188.,1360.,p.y))*(1.-smoothstep(990.,1115.,p.x));
      float lower=smoothstep(1268.,1404.,p.y)*(1.-smoothstep(816.,1020.,p.x));
      float a=spur*(1.-smoothstep(773.,1031.,p.x*.58+p.y*.42-36.));
      float b=lower*(1.-smoothstep(517.,813.,p.x));
      float twigA=spur*(1.-smoothstep(968.,1207.,p.y));
      float twigB=spur*(1.-smoothstep(528.,718.,p.x))*smoothstep(936.,1105.,p.y);
      float twigC=lower*(1.-smoothstep(307.,521.,p.x));
      float twigD=lower*(1.-smoothstep(1460.,1630.,p.y));
      float twigE=spur*smoothstep(800.,928.,p.x)*(1.-smoothstep(907.,1022.,p.y));
      float twigF=lower*smoothstep(1585.,1790.,p.y)*(1.-smoothstep(469.,671.,p.x));
      // Active stems follow a damped torsional response with distal lag.
      vec2 motion=hinge(p,vec2(994.,1258.),bend.x)*a
                 +hinge(p,vec2(776.,1719.),bend.y)*b
                 +hinge(p,vec2(746.,1026.),bend.z)*twigA
                 +hinge(p,vec2(605.,1118.),bend.w)*twigB
                 +hinge(p,vec2(451.,1580.),crown.x)*twigC
                 +hinge(p,vec2(526.,1633.),crown.y)*twigD
                 +hinge(p,vec2(896.,951.),crown.z)*twigE
                 +hinge(p,vec2(344.,1664.),crown.w)*twigF;
      motion+=vec2(leaf.x*b+leaf.y*a,leaf.z*b+leaf.w*a);
      // Where lateral spurs pass behind the large limbs, the depth and
      // mechanical transfer must both return to that of the supporting wood.
      float heel=(1.-smoothstep(1748.,1912.,p.y))*smoothstep(118.,281.,p.x);

      float freedom=heel*max(max(a,b),.55*max(twigA,twigE));
      p+=motion*heel;
      push=(bend.x*.32+bend.z*.46)*a+(bend.y*.36+crown.y*.38)*b+twigC*crown.x*.39+twigB*bend.w*.25;
      p+=camera*(-.28+freedom*(.89+.09*a+.19*b));
    }else p-=camera*.28;
    vec2 d=p-view.xy;
    vec2 pos=vec2(frame.x*d.x-frame.y*d.y,frame.y*d.x+frame.x*d.y);
    screen=pos/view.zw;
    gl_Position=vec4(2.*screen.x,-2.*screen.y,0.,1.);
    uv=layer==0 ? (rest-vec2(-1840.,118.))/vec2(4624.,2360.) : (rest-vec2(78.,724.))/vec2(1128.,1280.);
    location=rest;
    lightShift=push;
  }`
  const frag=`#version 300 es
  precision highp float;
  in vec2 uv;
  in vec2 screen;
  in vec2 location;
  in float lightShift;
  uniform sampler2D source;
  uniform highp int layer;
  out vec4 color;
  float grain(vec2 p){
    vec3 p3=fract(vec3(p.xyx)*vec3(.1071,.1037,.0973));
    p3+=dot(p3,p3.yzx+33.33);
    return fract((p3.x+p3.y)*p3.z)-.5;
  }
  void main(){
    float center=dot(screen*vec2(.92,1.12),screen*vec2(.92,1.12));
    float falloff=1.-.29*smoothstep(.068,.62,center);
    if(layer==0){
      // Preserve the fine branch silhouettes. Only the architecture well
      // behind the hanging flowers is allowed to fall outside the focus plane.
      float nearBuilding=smoothstep(1320.,1970.,location.y);
      float core=smoothstep(-135.,391.,location.x)*(1.-smoothstep(921.,1467.,location.x));
      float level=.11+core*.65+nearBuilding*1.19+.14*center;
      vec3 col=textureLod(source,uv,level).rgb;
      vec3 tone=vec3(dot(col,vec3(.83,.087,.033)),
                     dot(col,vec3(.027,.817,.047)),
                     dot(col,vec3(.062,.119,.765)));
      float deep=1.-smoothstep(.015,.46,tone.b);
      tone+=vec3(.005,.011,.021)*deep;
      float pale=smoothstep(.245,.81,col.r);
      tone=mix(tone,col*vec3(.854,.899,.94),pale);
      tone*=mix(1.026,.85,nearBuilding);
      tone*=falloff*(.96+.075*smoothstep(-.17,.29,-screen.y));
      tone+=grain(gl_FragCoord.xy)*.005;
      color=vec4(tone,1.);
    }else{
      float upper=1.-smoothstep(1030.,1360.,location.y);
      float away=smoothstep(573.,865.,location.x);
      float edge=1.-smoothstep(142.,317.,location.x);
      float blur=.115+.27*upper+.40*away+.30*edge;
      vec4 img=textureLod(source,uv,blur);
      if(img.a<.001)discard;
      float oblique=smoothstep(1375.,1780.,location.y);
      float grazing=.59*(1.-smoothstep(165.,389.,location.x))+.34*away;
      float gain=.977+lightShift*1.14-.094*grazing-.025*upper+.008*oblique;
      img.rgb*=gain*mix(1.,falloff,.73);
      img.rgb+=grain(gl_FragCoord.xy)*.011*img.a;
      color=img;
    }
  }`
  function shader(kind,code){
    const s=gl.createShader(kind)
    gl.shaderSource(s,code);gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    return s
  }
  const program=gl.createProgram(),a=shader(gl.VERTEX_SHADER,vert),b=shader(gl.FRAGMENT_SHADER,frag)
  gl.attachShader(program,a);gl.attachShader(program,b);gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.deleteShader(a);gl.deleteShader(b);gl.useProgram(program)
  const u={}
  for(const key of ['view','frame','camera','layer','source','bend','crown','leaf'])u[key]=gl.getUniformLocation(program,key)
  function mesh(x,y,w,h,nx,ny){
    const v=[],idx=[]
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      v.push(x+w*i/nx,y+h*j/ny)
      if(j<ny&&i<nx){
        const q=j*(nx+1)+i,r=q+nx+1
        idx.push(q,q+1,r,r,q+1,r+1)
      }
    }
    const vao=gl.createVertexArray()
    gl.bindVertexArray(vao);arrays.push(vao)
    const vs=gl.createBuffer(),is=gl.createBuffer()
    buffers.push(vs,is)
    gl.bindBuffer(gl.ARRAY_BUFFER,vs);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(v),gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,8,0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,is);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW)
    return {vao,count:idx.length}
  }
  const plane=mesh(X,Y,W,H,1,1),sprays=mesh(78,shelf,1128,tall,141,160)
  gl.uniform1i(u.source,0);gl.uniform4f(u.frame,C,S,0,0)
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE)
  gl.clearColor(.012,.022,.051,1)
  // Frequency-domain steady state for a damped branch, evaluated at integer
  // harmonics of 1/20 Hz. There is no temporal interpolation at the seam.
  const spectrum=[[1,.26,2.38],[2,.31,-1.32],[3,.49,1.01],[5,.34,-.39],[7,.20,.24],[11,.091,2.45],[14,.053,-.71],[19,.023,1.12]]
  const makeBeam=(strength,delay,omega,damp,side)=>{
    const coeff=spectrum.map(([k,gain,phase])=>{
      const w=k*PI/10,q=w/omega
      const a=1-q*q,b=2*damp*q
      const A=gain*strength/hypot(a,b)
      return [k,A,phase-atan2(b,a)-w*delay+side*(.17+.10*k)]
    })
    return (phase,wind)=>{
      let angle=0
      for(const [k,a,p] of coeff)angle+=sin(k*phase+p)*a
      return angle*wind
    }
  }
  const beams=[
   [.013,.27,3.6,.53,.08],[.0105,.60,3.1,.54,1.38],[.012,.39,5.6,.46,.55],
   [.016,.48,6.3,.46,1.06],[.010,.68,4.5,.48,1.66],[.013,.77,5.5,.51,1.85],
   [.017,.55,6.8,.45,.35],[.0098,.79,5.6,.47,1.18],
   [1.72,.75,3.9,.59,-1.4],[1.64,.56,4.2,.57,-1.7],
   [.97,.91,4.3,.57,2.8],[1.11,.76,4.2,.56,1.96]
  ].map(p=>makeBeam(...p))
  function render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
    if(ended||!canvas.width||!canvas.height)return
    const w=canvas.width,h=canvas.height
    const res=max(w/4420,h/2340),vw=w/res,vh=h/res
    const phase=(((+t||0)%20+20)%20)*PI/10
    const force=clamp(Number.isFinite(wind)?wind:1,0,1.85)
    const d=clamp(Number.isFinite(depth)?depth:1,0,1.85)
    const dx=clamp(+x||0,-1,1)*8.7*d,dy=clamp(+y||0,-1,1)*6.4*d
    const pose=beams.map(fn=>fn(phase,force))
    const frameX=clamp(px+clamp((3580-vw)/2360)*276,X+vw*.5+14,X+W-vw*.5-14),frameY=py
    if(taps)for(let j=max(0,taps.length-4);j<taps.length;j++){
      const it=taps[j]
      if(!it||it.age<0||it.age>3||!Number.isFinite(it.age))continue
      const qx=(it.x-.5)*vw,qy=(it.y-.5)*vh
      const ax=frameX+C*qx+S*qy,ay=frameY-S*qx+C*qy
      for(let k=0;k<2;k++){
        const r=hypot(ax-(k?394:682),ay-(k?1580:1023))
        const dt=it.age-.00055*r
        if(dt<0)continue
        const response=Math.sin(8.8*dt)*exp(-2.12*dt-r*r/115000)
        pose[k]+=.018*response
        pose[k?4:3]+=.017*response
      }
    }
    gl.viewport(0,0,w,h)
    gl.useProgram(program)
    gl.uniform4f(u.view,frameX,frameY,vw,vh)
    gl.uniform2f(u.camera,C*dx+S*dy,-S*dx+C*dy)
    gl.uniform4fv(u.bend,pose.slice(0,4));gl.uniform4fv(u.crown,pose.slice(4,8));gl.uniform4fv(u.leaf,pose.slice(8,12))
    gl.activeTexture(gl.TEXTURE0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(plane.vao);gl.uniform1i(u.layer,0)
    gl.bindTexture(gl.TEXTURE_2D,bg);gl.drawElements(gl.TRIANGLES,plane.count,gl.UNSIGNED_SHORT,0)
    gl.enable(gl.BLEND)
    gl.bindVertexArray(sprays.vao);gl.uniform1i(u.layer,1)
    gl.bindTexture(gl.TEXTURE_2D,branch);gl.drawElements(gl.TRIANGLES,sprays.count,gl.UNSIGNED_SHORT,0)
    gl.bindVertexArray(null)
  }
  return{render,dispose(){
    if(ended)return
    ended=true
    for(const vao of arrays)gl.deleteVertexArray(vao)
    for(const b of buffers)gl.deleteBuffer(b)
    for(const tex of textures)gl.deleteTexture(tex)
    gl.deleteProgram(program)
  }}
}
})()



;
/* The emerald pool, full-height panorama. All radiance comes from the supplied pool capture. */
;(() => {
  'use strict';
  const scenes=window.TideScenes=window.TideScenes||{};
  const quad=`#version 300 es
  precision highp float;
  out vec2 uv;
  void main(){
     vec2 q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
     uv=vec2(q.x,1.-q.y);gl_Position=vec4(q*2.-1.,0.,1.);
  }`;
  const canopy=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  in vec2 uv;
  uniform sampler2D trees;
  out vec4 frag;
  const vec3 luma=vec3(.2126,.7152,.0722);
  float light(vec3 c){return dot(c,luma);}
  float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  vec3 raw(vec2 p,float lod){
    vec2 xy=(p-vec2(80,120))/vec2(1120.,2340.);
    xy=1.-abs(mod(xy,2.)-1.);
    return textureLod(trees,xy,lod).rgb;
  }
  float bell(vec2 p, vec2 c, vec2 s){
    vec2 q=(p-c)/s;return exp(-dot(q,q));
  }
  void main(){
    // Keep small-angle reflection overscan on all sides. Work in original photograph pixels.
    vec2 uv0=vec2(uv.x,1.-uv.y);
    vec2 p=vec2(80.,120.)+uv0*vec2(1120.,2340.);

    float near=clamp(uv0.y,0.,1.);
    // Separate large photographed wavefronts from irregular leaves and open sky.
    float clear=0.;
    clear=max(clear,bell(p,vec2(731.,392.),vec2(107.,56.)));
    clear=max(clear,bell(p,vec2(1007.,472.),vec2(117.,65.)));
    clear=max(clear,bell(p,vec2(182.,480.),vec2(117.,62.)));
    clear=max(clear,bell(p,vec2(492.,775.),vec2(170.,105.)));
    clear=max(clear,bell(p,vec2(513.,896.),vec2(88.,57.)));
    clear=max(clear,bell(p,vec2(775.,742.),vec2(113.,78.)));
    clear=max(clear,bell(p,vec2(948.,843.),vec2(140.,90.)));
    clear=max(clear,bell(p,vec2(654.,1094.),vec2(229.,130.)));
    clear=max(clear,bell(p,vec2(871.,1095.),vec2(135.,91.)));
    clear=max(clear,bell(p,vec2(421.,1216.),vec2(97.,67.)));
    clear=max(clear,bell(p,vec2(40.,1032.),vec2(215.,153.)));
    clear=max(clear,bell(p,vec2(226.,580.),vec2(146.,94.)));
    clear=max(clear,bell(p,vec2(688.,568.),vec2(93.,54.)));
    clear=max(clear,bell(p,vec2(987.,642.),vec2(164.,96.)));
    clear=max(clear,bell(p,vec2(1156.,1124.),vec2(121.,140.)));
    clear=max(clear,bell(p,vec2(191.,273.),vec2(83.,45.)));
    clear=max(clear,bell(p,vec2(576.,278.),vec2(166.,88.)));
    clear=max(clear,bell(p,vec2(759.,267.),vec2(148.,80.)));
    clear=max(clear,bell(p,vec2(1066.,156.),vec2(153.,73.)));
    clear=max(clear,bell(p,vec2(354.,1728.),vec2(323.,258.)));
    clear=max(clear,bell(p,vec2(849.,1757.),vec2(239.,213.)));
    clear=max(clear,bell(p,vec2(1058.,1545.),vec2(205.,164.)));
    clear=max(clear,bell(p,vec2(953.,1346.),vec2(125.,94.)));
    clear=max(clear,bell(p,vec2(576.,1878.),vec2(78.,61.)));
    clear=max(clear,bell(p,vec2(1125.,2222.),vec2(193.,190.)));
    clear=max(clear,bell(p,vec2(417.,2340.),vec2(483.,359.)));
    clear=max(clear,bell(p,vec2(970.,2044.),vec2(117.,91.)));
    clear=max(clear,bell(p,vec2(77.,1320.),vec2(114.,81.)));
    clear=max(clear,bell(p,vec2(201.,1334.),vec2(62.,53.)));
    clear=max(clear,bell(p,vec2(872.,1446.),vec2(48.,38.)));
    float erase=smoothstep(.069,.44,clear);
    vec2 coarse=vec2(noise(p*vec2(.010,.015)+15.1),noise(p*vec2(.013,.009)-58.4))-.5;
    vec2 grain=vec2(noise(p*vec2(.047,.073)+18.1),noise(p*vec2(.057,.051)-5.3))-.5;
    vec2 q=p+(coarse*vec2(13.,18.)+grain*vec2(5.,8.))*(.34+erase*1.72)*(1.+.64*smoothstep(.45,.74,near));
    vec2 d=vec2(q.y*.76-q.x*.31+222.,q.x*.66+q.y*.43-205.);
    vec2 r=vec2(q.x*.695+q.y*.29+17.,q.y*.661+152.-q.x*.18);
    vec3 detail=raw(d,.15)-raw(d,2.8);
    vec3 detail2=raw(r,.48)-raw(r,3.04);
    vec3 lo=.5*raw(q,3.84)+.25*(raw(q+vec2(-8.,11.),3.85)+raw(q+vec2(8.,-11.),3.85));
    vec3 mid=raw(q,2.88);
    vec3 fine=raw(q+grain.yx*3.2,1.23);
    vec3 mean=mix(lo,mid,.64-.4*erase);
    // Remove the silver veil of the photographed fronts. Locally recover the darker
    // reflected colour on either side of them, preserving the bright sky opening.
    vec3 a=raw(q+vec2(11.,13.),2.60),b=raw(q+vec2(-13.,-12.),2.60);
    vec3 z=raw(q+vec2(-7.,13.),2.60),h=raw(q+vec2(14.,-7.),2.60);
    vec3 darker=mix(mix(a,b,smoothstep(-.19,.19,light(a)-light(b))),
                    mix(z,h,smoothstep(-.19,.19,light(z)-light(h))),.5);
    float opening=smoothstep(.01,.18,mean.b-mean.r)+smoothstep(.58,.85,light(mean));
    mean=mix(mean,darker,erase*.74*(1.-clamp(opening,0.,1.)));
    mean-=vec3(.012,.009,.044)*erase*(1.-clamp(opening,0.,1.));
    
    vec3 orig=raw(q,.05);
    float blue=smoothstep(.024,.14,mean.b-mean.r);
    float green=smoothstep(.0,.135,mean.g-mean.b);
    float lumin=light(mean);
    float signedDetail=light(detail)*.255+light(detail2)*.251;
    // Restore finer leaf reflections from a rippled part of this same photograph.
    vec2 leafUV=vec2(.904*q.x+.064*q.y,.396*q.y-.093*q.x+129.);
    vec3 microLeaf=raw(leafUV,.0)-raw(leafUV,1.75);
    signedDetail+=light(microLeaf)*(.203+.115*erase)*smoothstep(.012,.127,mean.g-mean.b);
    vec2 v=vec2(q.x*.72+q.y*.17,q.y*.294+104.);
    float broken=light(raw(v,.12))-light(raw(v,2.96));
    signedDetail+=broken*.397*erase;
    float edge=light(fine)-lumin;
    float print=light(orig)-light(fine);
    float excursion=(.87-.579*erase)*edge+signedDetail+(.83-.7*erase)*print;
    excursion+=.12*(light(raw(q+grain.yx*21.,.34))-lumin)*erase;
    excursion*=1.-.51*blue*smoothstep(.44,.76,lumin);
    vec3 pool=mean+(mean-.52)*.149;
    float diffuse=smoothstep(.09,.59,lumin)*(1.-smoothstep(.76,.93,lumin));
    float contrast=lumin+excursion;
    vec3 tree=pool+excursion*vec3(.714,.771,.515);
    vec3 deep=vec3(.018,.031,.012);
    tree=mix(deep,tree,smoothstep(.035,.167,contrast));
    vec3 sky=mix(vec3(.033,.063,.139),vec3(.55,.735,1.),smoothstep(.054,.635,contrast));
    sky=mix(sky,vec3(.929,.97,1.),smoothstep(.596,.949,contrast));
    sky=mix(sky,mean+excursion,.73);
    vec3 src=mix(tree,sky,blue);
    float silver=smoothstep(.631,.777,contrast+.018*blue+.014*diffuse);
    float pearly=pow(clamp(.42+contrast*.62,0.,1.),3.);
    src=mix(src,vec3(.912,.951,.992)*(.94+.086*pearly),silver*(1.-.73*blue));
    src=mix(src,orig,.102*(1.-erase));
    src+=vec3(.026,.025,-.004)*green;
    src=mix(src,mean+vec3(.061,.057,.021)*green,.107);
    src=mix(src,src*vec3(.993,1.013,1.036),blue);
    src=mix(src,(src-.327)*vec3(1.015,1.014,1.05)+.320,.81);
    vec3 blueBase=.5*(raw(q,3.97)+raw(q+coarse*31.,3.25));
    vec3 nearPool=blueBase+(mid-blueBase)*.64+(.22+.026*green)*(fine-mid)+.145*(orig-fine);
    nearPool+=vec3(.17,.19,.26)*(light(detail2)+.43*light(detail));
    nearPool+=vec3(-.013,-.005,.027)*blue;
    nearPool=(nearPool-.30)*1.077+.302;
    src=mix(src,nearPool,smoothstep(.42,.701,near)*(.47+.43*erase));
    float deepWater=smoothstep(.524,.869,near);
    src=mix(src,src*vec3(1.10,1.035,.927)+vec3(.009,.006,.013),deepWater);
    float glassy=smoothstep(.39,.8,light(src));
    src+=vec3(.004,-.004,.009)*glassy;
    frag=vec4(clamp(src,0.,1.),1.);
  }`;
  const landscape=`#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
uniform sampler2D plate;
out vec4 frag;
const vec3 luma=vec3(.2126,.7152,.0722);
float light(vec3 c){return dot(c,luma);}
float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float bell(vec2 p,vec2 c,vec2 r){
   vec2 d=(p-c)/r;return exp(-dot(d,d));
}
vec3 readPhoto(vec2 p,float lod){
   vec2 q=(p-vec2(80.,120.))/vec2(1120.,2340.);
   return textureLod(plate,clamp(q,vec2(.001),vec2(.999)),lod).rgb;
}
// Atlas coordinates are anchored to the source photograph and sampled at its native
// scale. The outer canopy uses overlapping, irregularly edged local pieces of it.
vec3 reflectPatch(vec2 p,vec2 centre,float seed,vec2 bend,out vec3 localMean){
    float ra=hash(centre+vec2(seed,41.6)),rb=hash(centre+vec2(38.8,seed));
    float rc=hash(centre.yx+vec2(55.9,2.1+seed)),rd=hash(centre+vec2(1.8,7.4+seed));
    vec2 pos=p-centre;
    vec2 here=(centre-vec2(640.,1290.))/vec2(4138.667,2328.)+.5;
    float sx=here.x,sy=here.y;
    float forest=step(.555,ra);
    float eastern=step(.5,sx);
    float southern=smoothstep(.27,.76,sy);
    float grove=mix(225.+253.*rb,766.+265.*rb,forest);
    float sxSky=mix(388.+233.*ra,644.+252.*rb,eastern);

    float anchorX=mix(grove,sxSky,southern);
    float anchorY=centre.y+352.*(rc-.5)+155.*sin(.00336*centre.x+rd*4.22);
    anchorY+=75.*cos(.002*centre.x+.0015*centre.y+ra*2.);
    anchorY-=155.*bell(here,vec2(.14,.36),vec2(.33,.23));
    anchorY-=225.*bell(here,vec2(.86,.32),vec2(.21,.24));
    float angle=(rc-.5)*.798;
    vec2 lookup=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*pos;
    lookup*=vec2(.847+.255*rd,.832+.27*ra);
    lookup+=vec2(anchorX,anchorY)+bend;
    if(lookup.x<87.)lookup.x=87.+abs(lookup.x-87.)*.90;
    if(lookup.x>1193.)lookup.x=1193.-abs(lookup.x-1193.)*.93;
    if(lookup.y<120.)lookup.y=120.+abs(lookup.y-120.)*.91;
    if(lookup.y>2457.)lookup.y=2457.-abs(lookup.y-2457.)*.92;
    localMean=readPhoto(lookup,4.52);return readPhoto(lookup,.025);
}
vec3 extend(vec2 p,vec2 uv0){
    float macro=noise(p*vec2(.0017,.0012)+3.72);
    float branches=noise(p*vec2(.0049,.0046)+24.6);
    float flecks=noise(p*vec2(.012,.019)+12.4);
    vec2 field=vec2(noise(p*vec2(.0018,.0021)-12.53),noise(p*vec2(.0021,.0031)-5.45))-.5;
    vec2 grain=vec2(noise(p*vec2(.0051,.0088)+6.83),noise(p*vec2(.011,.0089)-5.45))-.5;
    vec2 bend=(field*vec2(32.,42.)+grain*vec2(10.,11.));
    vec2 atlas=p+field*vec2(75.,119.)+grain*vec2(45.,42.);
    vec2 pitch=vec2(329.,469.);
    vec2 grid=(atlas+vec2(.145*atlas.y,.22*atlas.x))/pitch;
    vec2 point=floor(grid);
    vec2 part=fract(grid);
    vec3 sum=vec3(0.),shadeSum=vec3(0.),coarseSum=vec3(0.);
    float weight=0.;


    for(int j=0;j<2;j++){
       for(int i=0;i<2;i++){
          vec2 cell=vec2(i,j);
          vec2 centre=(point+cell)*pitch;centre=vec2(centre.x-.145*centre.y,centre.y-.22*centre.x)/.9681;
          vec2 ds=abs(part-cell);
          vec2 h=1.-ds*ds*(3.-2.*ds);
          float w=pow(max(0.,h.x*h.y),2.63);
          vec3 localMean;vec3 colour=reflectPatch(p,centre,26.38,bend,localMean);coarseSum+=w*localMean;
          sum+=colour*w;
          vec2 d=p-centre;
          float a=hash(centre+15.123),b=hash(centre+12.595),turn=hash(centre+4.753);
          vec2 wood=vec2(923.+94.*b,384.+255.*a);
          wood+=mat2(.83,.23*turn,-.23*turn,.835)*d+bend;
          wood.x=wood.x>1196.?2392.-wood.x:wood.x;
          wood.y=wood.y<122.?244.-wood.y:wood.y;
          vec3 shade=readPhoto(wood,.04);
          shadeSum+=shade*w;
          weight+=w;
       }
    }
    vec3 scene=sum/max(.0001,weight);
    // Preserve local contrast in the overlaps.
    scene=mix(scene,(scene-.291)*1.12+.286,(1.-smoothstep(.19,.59,weight))*.73);
    vec3 shade=shadeSum/max(.0001,weight);
    float away=smoothstep(.108,.302,abs(uv0.x-.5));
    vec3 aerial=coarseSum/max(.0001,weight);float holes=smoothstep(.105,.463,aerial.b-aerial.g*.42)*smoothstep(.26,.65,light(aerial));
    float glade=bell(uv0,vec2(.254,.363),vec2(.114,.173))+.67*bell(uv0,vec2(.911,.453),vec2(.113,.263));
    float skirt=smoothstep(.258,.527,uv0.y);
    float edge=.315*(branches-.5)+.201*(flecks-.5)+.32*(macro-.5);
    float block=smoothstep(.21,.82,holes+.27*away+edge-.063);
    float suppress=block*(1.-skirt)*(1.-glade*.93);
    float clear=1.-smoothstep(.54,.84,light(aerial));
    float weightShade=clamp((suppress*.91+.107*away)*(1.-skirt)*(.80+.2*clear),.0,.98);
    weightShade=smoothstep(.057,.817,weightShade+.061*(flecks-.5));
    scene=mix(scene,shade,weightShade);
    float valley=bell(uv0,vec2(.67,.5),vec2(.115,.19))+.84*bell(uv0,vec2(.041,.49),vec2(.123,.27));
    float overlay=smoothstep(.141,.64,valley+.23*(macro-.5)+.139*(branches-.5));
    scene=mix(scene,scene*vec3(.74,.79,.76),overlay);
    scene=mix(scene,scene*vec3(1.025,1.017,.99),smoothstep(.053,.28,scene.g-scene.b));
    float dapple=bell(uv0,vec2(.075,.136),vec2(.171,.223))+.78*bell(uv0,vec2(.787,.303),vec2(.19,.282));
    scene*=1.-.178*dapple+.082*glade;
    float cyan=smoothstep(.10,.28,scene.b-scene.g);
    scene=mix(scene,scene*vec3(1.061,1.028,.963),cyan*.68);
    return scene;
}
void main(){
    vec2 u=vec2(uv.x,1.-uv.y)*1.30-.15;
    vec2 p=vec2(640.,1290.)+(u-.5)*vec2(4138.66667,2328.);
    float m=noise(p*vec2(.0031,.0027)+17.);
    float n=noise(p*vec2(.011,.0081)+8.);
    float q=noise(p*vec2(.0234,.0194)-5.);
    float mask=1.-smoothstep(372.,513.,abs(p.x-640.)+(m-.5)*64.+(n-.5)*34.+(q-.5)*19.);
    vec2 home=p;
    if(home.y<122.)home.y=122.+(122.-home.y)*.63;
    if(home.y>2457.)home.y=2457.-(home.y-2457.)*.68;
    vec3 strip=readPhoto(home,.0);
    vec3 outer=strip;
    if(mask<.999)outer=extend(p,u);
    vec3 c=mix(outer,strip,mask);
    float shade=1.-.08*smoothstep(.28,.65,abs(u.x-.5));
    frag=vec4(clamp(c*shade,0.,1.),1.);
}
`;
  const dropVertex=`#version 300 es
  precision highp float;
  layout(location=0) in vec4 impact;
  layout(location=1) in vec4 wave;
  uniform float aspect;
  out vec2 relative;
  flat out vec4 impulse;
  flat out vec2 optics;
  void main(){
    vec2 local=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
    float age=impact.z,d=impact.y;
    float spread=.0125+.021*age;
    float extent=.01+wave.x*age+2.95*spread;
    relative=local*extent;
    float ellipse=.367+.494*d;
    float size=(.398+.603*d)*mix(.59,1.,smoothstep(.35,1.56,aspect));
    vec2 st=impact.xy+relative*size*vec2(1./aspect,ellipse);
    gl_Position=vec4(st.x*2.-1.,1.-st.y*2.,0.,1.);
    impulse=vec4(age,impact.w,wave.x,wave.y);
    optics=wave.zw;
  }`;
  const drops=`#version 300 es
  precision highp float;
  in vec2 relative;
  flat in vec4 impulse;
  flat in vec2 optics;
  out vec4 outSlope;
  float G(float x){return exp(-x*x);}
  void main(){
    float age=impulse.x,power=impulse.y;
    if(age<0.)discard;
    float radius=length(relative);
    float c=impulse.z;
    float front=.001+c*age+.007*(1.-exp(-age*24.));
    float width=.0102+.0161*age;
    float q=radius-front;
    if(abs(q)>width*2.7&&age>.144)discard;
    vec2 n=relative/max(radius,.00001);
    float phi=optics.x;
    vec2 p=relative;
    float irregular=.0022*sin(phi+p.x*43.+p.y*31.-age*2.3)+.00143*sin(2.1*phi+p.y*92.-p.x*21.+age*1.9)
                   +.00096*sin(p.y*171.+p.x*121.+phi*.33-age*2.4);
    q+=irregular*smoothstep(.0,.875,age);
    float u=q/width;
    float k=impulse.w/(1.+.095*age);
    float angle=k*q-.83*u*u+age*(4.8+2.1*optics.y)+phi*.10;
    float fade=(1.-smoothstep(1.34,2.56,age))*exp(-age*.82)/sqrt(1.+age*1.9);
    float profile=sin(angle)+.073*sin(angle*1.93-.3);
    float derivative=(cos(angle)+.143*cos(angle*1.93-.3))*(1.-1.66*u/(k*width))-(2.*u/(k*width))*profile;
    float fluctuation=.794+.144*sin(phi+relative.y*78.+relative.x*95.-age*4.)+.109*sin(relative.y*211.+relative.x*81.+age*8.+phi);
    float grad=G(u)*derivative*fade*power*fluctuation*smoothstep(0.,.0047,radius);
    grad+=.21*G((u+.95)*.925)*cos(angle*.74-age*7.+phi)*fade*power;
    if(age<.152){
       float s=.0026+.017*age;
       grad+=2.03*radius/s*G(radius/s)*power*exp(-age*24.);
       float tau=age/.152;
       grad+=G((tau-.32)/.238)*(.49+power*.3)*G((radius-.0041-.009*tau)/.0024)*cos(radius*670.-age*31.);
       grad-=power*G((radius-.0024)/.0027)*G((tau-.52)/.24);
    }
    vec2 slope=grad*n;
    outSlope=vec4(max(slope,0.),max(-slope,0.))*.397;
  }`;
  const rainVert=`#version 300 es
  precision highp float;
  layout(location=0) in vec4 impact;
  layout(location=1) in vec4 wave;
  uniform vec2 res;
  uniform float wind;
  out vec2 uvLocal;
  flat out vec4 attr;
  flat out vec2 centre;
  void main(){
    vec2 id=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
    float age=impact.z,energy=min(1.25,impact.w);
    if(age<-.126||age>.176){
      gl_Position=vec4(2.,2.,0.,1.);uvLocal=vec2(0);attr=vec4(0);centre=vec2(0);return;
    }
    float scale=(.68+.57*impact.y)*(.76+.46*energy)*mix(.59,1.,smoothstep(.35,1.56,res.x/res.y));
    float size=age<0.?.032:.028;
    vec2 pos=impact.xy;
    if(age<0.)pos+=vec2(.075*wind,.84)*age*.99;
    centre=pos;
    attr=vec4(age,energy,wave.z,wave.w);
    uvLocal=id*size;
    pos+=uvLocal*scale*vec2(res.y/res.x,1.);
    gl_Position=vec4(pos.x*2.-1.,1.-pos.y*2.,0.,1.);
  }`;
  const rainFrag=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D environment;
  uniform vec2 res;
  uniform float wind;
  in vec2 uvLocal;
  flat in vec4 attr;
  flat in vec2 centre;
  out vec4 outPixel;
  float g(float v){return exp(-v*v);}
  vec3 reflectSky(vec2 point){return textureLod(environment,clamp((point+.15)/1.30,.001,.999),1.8).rgb;}
  void main(){
    float age=attr.x;
    float energy=attr.y;
    float phase=attr.z;
    float scale=(.68+.57*centre.y)*mix(.59,1.,smoothstep(.35,1.56,res.x/res.y));
    float px=1./(res.y*scale);
    vec2 p=uvLocal;
    if(age<0.){
      float tilt=.0893*wind;
      float along=p.y/.016;
      float stroke=g((p.x-p.y*tilt)/max(.00078,px*.62))*g(along);
      float fade=smoothstep(-.126,-.06,age)*(1.-smoothstep(-.016,0.,age));
      float bright=stroke*fade*.145*(.54+.43*energy);
      if(bright<.007)discard;
      outPixel=vec4(vec3(.86,.96,1.),bright);return;
    }
    float tm=age/.176;
    float minimumD=10.,rad=.001;
    vec2 ball=vec2(0.);
    for(int j=0;j<4;j++){
      float i=float(j);
      float theta=phase+i*2.38;
      float duration=1.-.1*i;
      float a=tm/duration;
      if(a>1.)continue;
      float rise=4.*a*(1.-a);
      float distance=.002+.018*a*(.69+.24*sin(phase+3.11*i));
      vec2 dir=vec2(cos(theta),sin(theta)*.62);
      vec2 c=distance*dir-vec2(0.,(.008+.006*cos(theta+2.23*i))*rise);
      float radius=(.00075+.00094*energy)*(.95-.09*i)*(.72+.28*rise);
      if(j==0){c=vec2(.002*sin(phase)*tm,-.018*rise*energy);radius*=1.44;}
      vec2 offset=p-c;
      float d=length(offset)-radius;
      if(d<minimumD){minimumD=d;rad=radius;ball=offset;}
    }
    float aa=max(.00025,px*.42);
    float mask=1.-smoothstep(-aa,aa,minimumD);
    mask*=smoothstep(.0,.07,tm)*(1.-smoothstep(.70,1.,tm));
    if(mask<.015)discard;
    vec2 s=ball/max(rad,.0001);
    float z=sqrt(max(0.,1.-dot(s,s)));
    vec3 n=normalize(vec3(s,z+.015));
    float spec=pow(clamp(dot(n,normalize(vec3(-.45,-.55,.77))),0.,1.),11.);
    float edge=pow(max(0.,1.-n.z),2.0);
    vec3 reflection=reflectSky(centre+n.xy*.22);
    vec3 transmitted=reflectSky(centre-n.xy*.105);
    vec3 color=mix(transmitted*.70,reflection,.36+.45*edge);
    color+=vec3(.94,.97,1.)*(spec*.97+.27*edge+.064);
    outPixel=vec4(min(vec3(1.),color),mask*.70);
  }`;
  const water=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D environment,slopes;
  uniform vec2 res,look;
  uniform float breeze,time,depth;
  in vec2 uv;
  out vec4 frag;
  float sat(float x){return clamp(x,0.,1.);}
  float G(float x){return exp(-x*x);}
  vec3 env(vec2 p,float lod){return textureLod(environment,clamp((p+.15)/1.30,.001,.999),lod).rgb;}
  void main(){
    float aspect=res.x/res.y;
    vec2 p=vec2((uv.x-.5)*aspect,(uv.y-.5)*1.90);
    float t=time;
    vec4 h=texture(slopes,vec2(uv.x,1.-uv.y));
    vec2 rain=(h.xy-h.zw)*2.5188917;
    // A few trains of low-amplitude wind waves. Their temporal frequencies are integer
    // harmonics of the 20-second period. There is no oscillating full-frame distortion.
    float s0=sin(dot(p,vec2(8.41,13.6))+t*2.);
    float s1=sin(dot(p,vec2(-21.5,36.1))-t*5.);
    float s2=sin(dot(p,vec2(52.5,70.4))+s0*1.3-t*5.);
    float s3=sin(dot(p,vec2(-96.1,65.4))+s1*1.2+t*9.);
    float s4=sin(dot(p,vec2(108.1,156.3))+s1*1.65-t*11.);
    float s5=sin(dot(p,vec2(-161.2,241.6))+s2*1.25+t*13.);
    vec2 rip=vec2(.54*s0-.63*s1+.44*s2-.33*s3+.19*s4-.094*s5,
                   .84*s0+.86*s1+.55*s2+.21*s3+.31*s4+.142*s5);
    float local=.56+.16*sin(4.8*p.y+9.7*p.x-t)+.16*sin(9.1*p.y-3.55*p.x+t*2.);
    vec2 wind=rip*local*(.48+.52*breeze);
    float s6=sin(dot(p,vec2(46.,318.))+s3*1.53+s1-t*16.);
    float s7=sin(dot(p,vec2(-218.,367.))+s2*.93+s1*.76+t*19.);
    vec2 drift=(wind+vec2(.107*s6-.081*s7,.137*s6+.092*s7))*vec2(.00088,.00125);
    vec2 ray=rain/(1.+.42*dot(rain,rain));
    float portrait=1.-smoothstep(.48,1.69,aspect);
    vec2 field=vec2(mix(1.,.419,portrait),1.);
    vec2 base=(uv-.5)*field+.5+look*vec2(.005,.006)*depth;
    vec2 extent=base+drift+ray*vec2(.114,.192);
    vec2 da=dFdx(extent),db=dFdy(extent);
    vec2 major=dot(da,da)>dot(db,db)?da:db;
    float footprint=max(length(da*res),length(db*res));
    float lod=clamp(log2(max(1.,footprint))*.749,.0,4.18);
    vec3 pool=env(extent,lod);
    if(footprint>2.4){
       vec3 band=.5*(env(extent+major*.252,lod)+env(extent-major*.252,lod));
       pool=mix(pool,band,.57*smoothstep(2.4,6.5,footprint));
    }
    float strength=length(rain);
    vec2 der=rain+.008*wind;
    vec3 normal=normalize(vec3(-der*.43,1.));
    vec3 view=normalize(vec3(.26*(uv.x-.5),-.92,.469+.328*uv.y));
    vec3 refl=reflect(-view,normal);
    float fres=.025+.975*pow(1.-sat(dot(normal,view)),4.5);
    float reach=smoothstep(.014,.19,strength);
    float facing=dot(normal,normalize(vec3(.032,-.27,.97)));
    float reflection=pow(sat(facing),42.);
    float hot=pow(sat(dot(refl,normalize(vec3(.005,.84,.54)))),477.);
    vec3 c=pool;
    // Distant openings in the canopy flash only on appropriately tilted facets.
    vec2 br=vec2(.365,.369)+vec2(.060,.081)*sin(3.1*p.yx+p.y+t*2.);
    vec2 patchDir=normalize(br-base+vec2(.002));
    float aperture=dot(der,patchDir);
    float irregularity=clamp(.44+.32*s1+.16*s0+.10*s4,.03,1.);
    float angular=G((aperture-.127-.053*irregularity)/.059)*smoothstep(.021,.176,strength);
    float reflectedPatch=angular*(.65+.35*irregularity);
    c=mix(c,mix(vec3(.887,.934,.998),vec3(.454,.661,.948),smoothstep(.44,.91,uv.y)),reflectedPatch*(.557-.099*uv.y));
    c*=1.-.23*smoothstep(.02,.35,-rain.y+.28*rain.x);
    c+=vec3(.086,.118,.171)*reflection*reach;
    c=mix(c,vec3(.937,.972,1.),sat(max(0.,fres-.10)*1.03+hot*.24*reach));
    c*=1.-.087*dot(uv-.5,uv-.5);
    frag=vec4(clamp(c,0.,1.),1.);
  }`;
  const frac=x=>x-Math.floor(x);
  const hash=n=>frac(Math.sin(n*143.724+517.345)*27131.866);
  scenes.forest=(canvas)=>{
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,desynchronized:false,premultipliedAlpha:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl)throw new Error('WebGL 2 is required for the rain reflections.');
    const image=window.TideAssets?.forest;
    if(!image?.naturalWidth)throw new Error('The rain-pool image has not been decoded.');
    const fp16=Boolean(gl.getExtension("EXT_color_buffer_float"));
    const store=[],hold=(o,remove)=>{store.push(()=>gl[remove](o));return o;};
    function shader(type,source){
      const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    function program(vs,fs,keys){
      const v=shader(gl.VERTEX_SHADER,vs),f=shader(gl.FRAGMENT_SHADER,fs),p=hold(gl.createProgram(),'deleteProgram');
      gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);gl.deleteShader(v);gl.deleteShader(f);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      const u={p};for(const k of keys.split(' '))u[k]=gl.getUniformLocation(p,k);return u;
    }
    function tex(mips){
      const t=hold(gl.createTexture(),'deleteTexture');gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mips?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return t;
    }
    const bind=(t,i=0)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t)};
    function target(targetTex,width,height){
      const useF16=fp16&&targetTex===waves;
      bind(targetTex);gl.texImage2D(gl.TEXTURE_2D,0,useF16?gl.RGBA16F:gl.RGBA8,width,height,0,gl.RGBA,useF16?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,targetTex,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Water rendering surface incomplete.');
      gl.viewport(0,0,width,height);
    }
    const sparkles=program(rainVert,rainFrag,'environment res wind');
    const pano=program(quad,landscape,'plate'),env=program(quad,canopy,'trees'),packets=program(dropVertex,drops,'aspect'),plane=program(quad,water,'res look breeze time depth environment slopes');
    const vao=hold(gl.createVertexArray(),'deleteVertexArray'),empty=hold(gl.createVertexArray(),'deleteVertexArray'),buffer=hold(gl.createBuffer(),'deleteBuffer');
    const framebuffer=hold(gl.createFramebuffer(),'deleteFramebuffer');
    gl.activeTexture(gl.TEXTURE0);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.BLEND);
    // Physically remove the surrounding viewer before building a mip pyramid.
    const photo=document.createElement('canvas');photo.width=1120;photo.height=2340;
    photo.getContext('2d',{alpha:false}).drawImage(image,80,120,1120,2340,0,0,1120,2340);
    const src=tex(true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,photo);gl.generateMipmap(gl.TEXTURE_2D);
    photo.width=photo.height=1;
    const plate=tex(true),backdrop=tex(true),waves=tex(false),maxSide=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const bw=Math.min(maxSide,5120),bh=Math.round(bw*9/16);
    gl.bindVertexArray(empty);target(plate,1120,2340);gl.useProgram(env.p);bind(src);gl.uniform1i(env.trees,0);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(plate);gl.generateMipmap(gl.TEXTURE_2D);
    target(backdrop,bw,bh);gl.useProgram(pano.p);bind(plate);gl.uniform1i(pano.plate,0);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(backdrop);gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    const cap=174,data=new Float32Array(8*cap);
    gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
    for(let j=0;j<2;j++){gl.enableVertexAttribArray(j);gl.vertexAttribDivisor(j,1);gl.vertexAttribPointer(j,4,gl.FLOAT,false,32,j*16)}
    let sizeW=0,sizeH=0,count=0,dead=false;
    function add(x,y,age,power,speed,freq,phase,seed){
      if(count>=cap||age<-.15||age>2.57)return;
      let j=count++*8;data[j++]=x;data[j++]=y;data[j++]=age;data[j++]=power;data[j++]=speed;data[j++]=freq;data[j++]=phase;data[j]=seed;
    }
    function render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
      if(dead)return;
      const width=canvas.width,height=canvas.height;if(!width||!height)return;
      const ratio=width/height;
      const quality=Math.min(1.20,3456/width,1944/height);
      const mw=Math.min(maxSide,Math.max(2,Math.round(quality*width))),mh=Math.min(maxSide,Math.max(2,Math.round(quality*height)));
      gl.disable(gl.SCISSOR_TEST);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
      if(mw!==sizeW||mh!==sizeH){target(waves,mw,mh);sizeW=mw;sizeH=mh}
      else{gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.viewport(0,0,mw,mh)}
      count=0;
      const time=((t%20)+20)%20;
      // The observer sees a quiet, slightly slowed shower. Seed the complete period,
      // including incoming wavefronts born during the previous period.
      const total=353,cycle=total/29.7,tempo=total/cycle;
      const phase=(time-2.78)*(cycle/20)+2.78;
      const start=Math.floor((phase-2.64)*tempo);
      for(let i=start;i<=Math.floor((phase+.156)*tempo);i++){
        const seed=((i%total+total)%total)*7.6+111.372;
        const life=phase-(i+.08+hash(seed+1)*.84)/tempo;
        const u=hash(seed+14.786)*1.102-.051,v=hash(seed+51.421)*1.130-.065;
        const velocity=.103+.078*hash(seed+5.67),energy=.309+.807*hash(seed+157.)**1.47;
        add(u,v,life,energy*(.87+.13*wind),velocity,173+94*hash(seed+6.9),hash(seed+11.13)*6.283,hash(seed+18.42));
      }
      // Occasional closer drops resolve the larger, steeper near-field waves.
      for(let j=0;j<12;j++){
        const d=(time-2.78+1.29-j*20/12+40)%20;
        if(d>4.28)continue;
        const sx=j===0?.422:.105+.79*hash(j*11.24+77.05);
        const sy=j===0?.704:.615+.342*hash(j*8.73+4.59);
        add(sx,sy,d*.616,.94+.26*hash(j*9.37+2.5),.169+.029*hash(j*17.48+4.6),193+42*hash(j*1.9),3.18+hash(j*1.2),.39);
      }
      for(const hit of taps)if(hit&&Number.isFinite(hit.age)&&Number.isFinite(hit.x)&&Number.isFinite(hit.y))add(hit.x,hit.y,hit.age,1.31,.186,321,1.03,0);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.bindVertexArray(vao);gl.useProgram(packets.p);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,count*8);
      gl.uniform1f(packets.aspect,ratio);
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE);gl.drawArraysInstanced(gl.TRIANGLES,0,3,count);
      gl.disable(gl.BLEND);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);gl.useProgram(plane.p);
      gl.bindVertexArray(empty);bind(backdrop,0);bind(waves,1);gl.uniform1i(plane.environment,0);gl.uniform1i(plane.slopes,1);
      gl.uniform2f(plane.res,width,height);gl.uniform2f(plane.look,x,y);gl.uniform1f(plane.time,time*Math.PI*.1);gl.uniform1f(plane.depth,depth);gl.uniform1f(plane.breeze,wind);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindVertexArray(vao);gl.useProgram(sparkles.p);
      gl.uniform1i(sparkles.environment,0);gl.uniform1f(sparkles.wind,wind);gl.uniform2f(sparkles.res,width,height);
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES,0,3,count);
      gl.disable(gl.BLEND);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.activeTexture(gl.TEXTURE0);
    }
    return {render,dispose(){if(dead)return;dead=true;gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(null);gl.useProgram(null);while(store.length)store.pop()()}};
  };
})();

;
(() => {
  'use strict';
  const scenes = window.TideScenes = window.TideScenes || {};
  // Pixel coordinates in the 1284 x 2778 source. The upload is limited to
  // the live photograph, wholly between the status and playback controls.
  const first = 115, last = 2476, w = 1280, h = last-first;
  function original(image) {
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const s=image.naturalWidth/1284;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,2*s,first*s,w*s,h*s,0,0,w,h);
    const p=ctx.getImageData(0,0,w,h).data;
    const sea=document.createElement('canvas');
    sea.width=w;sea.height=1040;
    const m=sea.getContext('2d',{willReadFrequently:true});
    // Water boundary in the original photograph relative to line 1130.
    const edge=[[380,28],[1190,26],[1184,36],[1181,54],[1189,62],[1175,84],[1168,90],
    [1171,113],[1164,142],[1153,161],[1157,184],[1167,197],[1169,213],[1186,247],
    [1184,263],[1191,280],[1184,295],[1176,304],[1170,325],[1161,330],[1152,344],
    [1156,386],[1153,402],[1141,407],[1138,420],[1132,422],[1120,449],[1097,454],
    [1085,465],[1065,472],[1051,480],[1048,499],[1038,520],[1036,532],[1015,551],
    [1015,560],[1049,600],[1055,620],[1084,648],[1103,670],[1132,697],[1120,713],
    [1132,736],[1122,759],[1115,781],[1091,783],[1063,776],[1045,785],[1018,813],
    [1009,827],[986,819],[968,819],[943,828],[924,842],[899,837],[879,843],
    [853,860],[839,875],[814,892],[803,900],[776,911],[760,916],[745,928],
    [712,948],[697,966],[680,971],[662,981],[642,977],[620,983],[583,978],
    [548,955],[530,952],[508,936],[477,943],[456,951],[429,913],[408,911],
    [386,895],[357,889],[335,861],[307,862],[276,857],[244,863],[237,841],
    [216,819],[198,804],[177,801],[169,772],[162,755],[137,736],[123,714],
    [117,718],[96,703],[73,701],[77,685],[93,660],[103,628],[110,601],
    [104,572],[99,546],[114,519],[126,484],[124,453],[110,426],[100,419],[93,376],
    [76,348],[58,303],[42,270],[34,247],[44,216],[38,204],[38,187],[132,176],
    [194,154],[244,151],[317,141],[375,130],[384,119],[389,101],[389,89],[392,78],[387,54]];
    m.translate(-2,0);m.beginPath(); for(const pt of edge)m.lineTo(...pt);m.closePath();m.fill();
    const bits=m.getImageData(0,0,w,sea.height).data;
    const dist=new Uint16Array(w*sea.height);
    for(let i=0;i<dist.length;i++)dist[i]=bits[i*4+3]>190?4096:0;
    for(let i=w+1;i<dist.length;i++)if(dist[i])
      dist[i]=Math.min(dist[i-1]+3,dist[i-w]+3,dist[i-w-1]+4,dist[i-w+1]+4,dist[i]);
    for(let i=dist.length-w-2;i>=0;i--)if(dist[i])
      dist[i]=Math.min(dist[i+1]+3,dist[i+w]+3,dist[i+w+1]+4,dist[i+w-1]+4,dist[i]);
    for(let i=3;i<p.length;i+=4)p[i]=0;
    for(let i=0;i<dist.length;i++)p[((1130-first)*w+i)*4+3]=Math.min(255,dist[i]*3);
    return new Uint8Array(p.buffer);
  }
  // Band-limited, tileable wave packets. RGB store two quadrature phases
  // and a second, independent band for changing reflections.
  function packets(){
    const N=256,data=new Uint8Array(4*N*N), v=new Float32Array(4*N*N);
    let state=287946;
    const rnd=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
    const TAU=2*Math.PI;
    for(let j=0;j<56;j++){
      const th=(rnd()-.5)*2.6, k=3.25+10*rnd()**1.85;
      const ax=Math.round(k*Math.sin(th)), ay=Math.round(k*Math.cos(th));
      const add=j%2*2,m=(.55+rnd()*.6)/Math.sqrt(28),ph=TAU*rnd();
      const cs=new Float32Array(N),sn=new Float32Array(N);
      for(let x=0;x<N;x++){cs[x]=m*Math.cos(x*TAU/N+ph);sn[x]=m*Math.sin(x*TAU/N+ph);}
      for(let y=0;y<N;y++) for(let x=0;x<N;x++) {
        const i=(y*N+x)*4+add, L=(x*ax+y*ay)&255;
        v[i]+=cs[L];v[i+1]+=sn[L];
      }
    }
    for(let i=0;i<v.length;i++)data[i]=Math.max(0,Math.min(255,Math.round(127.5+v[i]*61)));
    return data;
  }
  const vs=`#version 300 es
  out vec2 st;
  void main(){
    vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
    st=vec2(p.x,1.-p.y);
    gl_Position=vec4(p*2.-1.,0.,1.);
  }`;
  const rock=`#version 300 es
  precision highp float;
  in vec2 st;
  out vec4 outColor;
  uniform sampler2D frame;
  const vec2 size=vec2(1280.,2361.);
  vec2 map(vec2 p){return (p-vec2(2.,115.))/size;}
  vec4 photo(vec2 p){return textureLod(frame,map(p),0.);}
  vec3 hash(vec2 q){
    vec3 p=fract(q.xyx*vec3(.1031,.103,.0973));
    p+=dot(p,p.yxz+33.33);
    return fract((p.xxy+p.yxx)*p.zyx);
  }
  float n(vec2 p){
    vec2 i=floor(p), t=fract(p);t=t*t*(3.-2.*t);
    return mix(mix(hash(i).x,hash(i+vec2(1.,0.)).x,t.x),
               mix(hash(i+vec2(0.,1.)).x,hash(i+1.).x,t.x),t.y);
  }
  mat2 rotate(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
  float contour(vec2 q){
    float v=n(q)*.52;
    q=rotate(.64)*q*2.19+4.74;v+=n(q)*.25;
    q=rotate(.57)*q*2.11+4.63;v+=n(q)*.122;
    q=rotate(.72)*q*2.19+3.43;v+=n(q)*.065;
    q=rotate(.64)*q*2.21+6.63;v+=n(q)*.032;
    q=rotate(.58)*q*2.23+4.63;v+=n(q)*.016;
    return v;
  }
  // Only interior stone. All source rectangles are below the status line,
  // above the controls and clear of both the ocean and the sky.
  vec4 field(int t){
    if(t==0)return vec4(196.,312.,166.,171.);
    if(t==1)return vec4(595.,261.,251.,134.);
    if(t==2)return vec4(869.,282.,235.,144.);
    if(t==3)return vec4(1137.,407.,127.,275.);
    if(t==4)return vec4(208.,2305.,187.,153.);
    if(t==5)return vec4(472.,2356.,224.,103.);
    if(t==6)return vec4(772.,2349.,238.,108.);
    if(t==7)return vec4(1078.,2225.,185.,183.);
    if(t==8)return vec4(138.,664.,121.,162.);
    return vec4(1138.,342.,121.,201.);
  }
  vec3 stone(vec2 q,vec2 id,float near,out float wt){
    vec3 h=hash(id+19.62),g=hash(id*1.72-8.52);
    int sel=int(floor(h.x*8.999));
    if(sel==8 && (g.x<.72 || near<.5)) sel=(g.z>.56?1:0);
    if(near>1.5){
      sel=int(h.x*4.);
      sel=sel==0?4:(sel==1?5:(sel==2?1:6));
    }
    vec4 win=field(sel);
    vec2 local=rotate((g.y-.5)*1.12+(sel==5||sel==6?1.17:0.))*(q-id);
    float d=dot(local,local);
    float a=max(.0,1.-d);
    wt=a*a*a*a*(.66+g.x*.81);
    if(wt<=.00001)return vec3(0.);
    vec2 offset=(g.xz-.5)*.35;
    vec2 xy=win.xy+win.zw*(local*.79+offset);
    vec3 raw=photo(xy).rgb;
    vec3 low=textureLod(frame,map(xy),2.8).rgb;
    if(near>1.5){
      float l=dot(raw,vec3(.22,.66,.12)),lm=dot(low,vec3(.22,.66,.12));
      float disp=clamp((l-lm)/max(.046,lm),-.58,.84);
      return vec3(disp);
    }
    raw+=clamp((raw-low)*.31,-.028,.05);
    if(sel==5||sel==8)raw*=vec3(.55,.54,.55);
    if(sel==4||sel==2)raw*=.90;
    float y=dot(raw,vec3(.28,.58,.14));
    wt*=1.+min(.69,3.2*y);
    return raw*(.87+h.z*.32);
  }
  vec3 sampleWall(vec2 s,float near){
    vec2 cell=floor(s);vec3 total=vec3(0.);float norm=0.;
    for(int i=0;i<4;i++){
      vec2 id=cell+vec2(float(i&1),float(i>>1));
      float wt;vec3 c=stone(s,id,near,wt);
      total+=c*wt;norm+=wt;
    }
    return total/max(.0001,norm);
  }
  vec3 walls(vec2 p,float side,float depth,float flow,float chis){
    vec2 geo=vec2(p.x+side*.00015*(p.y-1218.)*(p.y-1218.),p.y);
    geo+=vec2(flow-.5,chis-.5)*vec2(23.,18.);
    vec2 crag=rotate(side*.49)*geo;
    vec2 q=crag/vec2(375.,323.)+vec2(12.77,8.35);
    vec3 mass=sampleWall(q,0.);
    vec3 stria=sampleWall(rotate(.42)*crag/vec2(285.,247.)+23.4,1.);
    vec3 e=sampleWall(rotate(-.24)*crag/vec2(206.,182.)-57.07,1.);
    float w=smoothstep(.19,.84,chis);
    vec2 dip=vec2(depth,p.y)+vec2(1733.,125.)*side;
    float canyon=contour(rotate(-.67)*dip/vec2(293.,552.));
    float face=contour(rotate(.23)*dip/vec2(88.,231.));
    float small=contour(rotate(-.36)*dip/vec2(31.,64.));
    float spur=contour(rotate(.57)*dip/vec2(14.,26.));
    float shape=(flow-.5)*337.+(chis-.5)*211.+(face-.5)*74.+(small-.5)*31.+(spur-.5)*10.;
    float e1=depth-(side>0.?120.:194.)-.000194*(p.y-1177.)*(p.y-1134.)+shape;
    float e2=depth-(side>0.?765.:798.)+.26*side*(p.y-1020.)+shape*1.26+(canyon-.5)*351.;
    float e3=p.y-2160.+.207*depth-shape*.97+146.*(canyon-.5);
    float ed=min(min(abs(e1),abs(e2)),abs(e3));
    float chin=smoothstep(-6.,7.,e1);
    float fore=smoothstep(-7.,9.,e2);
    float sill=smoothstep(-10.,14.,e3);
    vec3 c=mix(mass,stria,.31+.33*w);
    c=mix(c,e,.19);
    vec2 slide=(rotate(-.32*side)*geo)/vec2(332.,437.);
    vec3 lens=sampleWall(slide+vec2(-12.15,16.77),1.);
    vec3 stepA=sampleWall(rotate(-.32)*geo/vec2(283.,431.)-12.4,1.);
    lens=mix(lens,stepA,.36);
    c=mix(c,lens*.95,chin*.85);
    c=mix(c,mix(stria,mass,.33)*.91,fore);
    c=mix(c,mix(e,stepA,.36)*.96,sill*.89);
    float l=dot(c,vec3(.29,.58,.13));
    vec3 shadow=vec3(.78,.84,.85);
    vec3 bounce=vec3(.72,1.,1.16);
    float wash=exp(-pow(abs(p.y-1530.)/722.,2.))*exp(-depth*.00168);
    vec3 tint=mix(shadow,bounce,.39*wash);
    c=mix(c,vec3(l)*tint,.41);
    float light=mix(.59,1.12,smoothstep(.24,.71,flow));
    float away=exp(-depth*.00067);
    float ridge=exp(-ed/19.)*smoothstep(.18,.77,face+.51*(spur-.5));
    float cut=(1.-smoothstep(-9.,3.,e1))*exp(min(0.,e1)/60.)+
              (1.-smoothstep(-9.,5.,e2))*exp(min(0.,e2)/120.)+
              (1.-smoothstep(-8.,11.,e3))*exp(min(0.,e3)/57.);
    float slideL=mix(.71,1.33,smoothstep(.25,.71,face*.58+small*.42));
    float sky=1.-smoothstep(0.,1424.,depth);
    float pull=mix(.84,1.12,smoothstep(.28,.73,canyon));
    c*=light*pull*slideL*(.63+away*.35)*(1.-.46*min(1.,cut));
    c+=vec3(.028,.047,.052)*ridge*(.29+.94*sky)*(.42+small*.74);
    c+=vec3(.009,.009,.004)*sill*face*.79;
    float glancing=exp(-abs((p.y-1170.)/720.))*exp(-depth/593.);
    c*=mix(vec3(1.03,1.01,.915),vec3(.88,1.06,1.17),glancing);
    c+=vec3(.003,.006,.011)*glancing;
    c*=1.-.2*smoothstep(801.,1576.,depth);
    vec2 u=rotate(.29*side)*geo/vec2(138.,109.)+48.8;
    float fine=sampleWall(u,2.).x;
    float facets=sampleWall(rotate(.59)*u*.62-21.5,2.).x;
    c+=min(c+.01,vec3(.167))*(fine*.424+facets*.265);
    c+=vec3(.0037,.0047,.0028)+vec3(.001,.004,.011)*wash;
    return c;
  }
  void main(){
    vec2 uv=vec2(st.x,1.-st.y);
    vec2 p=vec2(642.,1295.5)+(uv-.5)*vec2(4197.333333,2361.);
    float side=sign(p.x-642.),inset=640.-abs(p.x-642.);
    vec4 orig=photo(p);
    if(inset>160.){
      outColor=orig;return;
    }
    float dep=max(0.,-inset);
    float flow=contour((p+vec2(740.,139.))/421.);
    float cuts=contour(rotate(.46)*p/vec2(177.,240.));
    vec3 extended=walls(p,side,dep,flow,cuts);
    float s=smoothstep(825.,1245.,p.y)*(1.-smoothstep(1638.,2083.,p.y));
    float collar=mix(124.,side<0.?21.:34.,s)*(.67+.57*cuts+.19*flow);
    float overlap=smoothstep(.0,collar,inset);
    vec3 color=mix(extended,orig.rgb,overlap);
    outColor=vec4(color,orig.a*overlap);
  }`;
  const fs=`#version 300 es
  precision highp float;
  in vec2 st;
  out vec4 outColor;
  uniform sampler2D frame, surf, panorama;
  uniform float aspect, wind, phase, uHeight;
  uniform vec3 taps[5];
  uniform vec2 cursor;
  const vec2 size=vec2(1280.,2361.);
  const float TAU=6.28318530718;
  vec2 map(vec2 p){return (p-vec2(2.,115.))/size;}
  vec4 photo(vec2 p){return textureLod(frame,map(p),0.);}
  float grain(vec2 q){
    vec3 v=fract(q.xyx*vec3(.1031,.1030,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z)-.5;
  }
  vec3 lo(vec2 p,float l){return textureLod(frame,map(p),l).rgb;}
  vec2 wave(vec2 p,float n,float offset){
    vec4 z=textureLod(surf,p,0.)*2.-1.;
    float a=-phase*n+offset;
    vec2 f=vec2(cos(a),sin(a));return vec2(dot(z.rg,f),dot(z.ba,f));
  }
  vec2 viewport(vec2 uv){
    return (uv-.5)*vec2(min(1.,aspect/(16./9.)),min(1.,(16./9.)/aspect))+.5;
  }
  vec2 perspective(vec2 uv){
    return vec2(642.,1295.5)+(uv-.5)*vec2(4197.333333,2361.);
  }
  vec3 sea(vec2 uv,vec2 pt,vec4 base){
    float d=max(.0,(pt.y-1157.)/757.);
    float cut=smoothstep(.07,.76,base.a);
    float strength=clamp(.54+.46*wind,.2,1.46);
    // Orbital motion grows continuously toward the lens. Four dispersive
    // bands use integer temporal harmonics so both position and speed loop.
    vec2 q=vec2((pt.x-720.)/(570.+234.*d),log(1.+d*1.85)*1.03);
    vec2 A=wave(q+vec2(.09,.18),-5.,.1);
    vec2 B=wave(q*vec2(1.86,2.42)+vec2(.56,.2)+A*.013,-8.,1.21);
    vec2 C=wave(q*vec2(3.7,4.82)+vec2(.5,.79)+.011*B,-11.,.74);
    vec2 D=wave(q*vec2(6.42,9.27)+vec2(.08,.63)+.007*C,-14.,.128);
    vec2 shift=(A*vec2(6.5,5.9)+B*vec2(3.55,2.7)+C*vec2(1.46,1.14)+D*vec2(.52,.46));
    shift*=vec2(.21+.96*d,.089+1.1*d)*strength;
    shift+=vec2(.7*cos(phase*3.+q.x*2.),1.4*sin(phase*4.+q.y*4.))*d;
    shift+=cursor*vec2(1.4,.72)*d;
    float strike=0.;
    for(int i=0;i<5;i++){
      vec3 tap=taps[i];if(tap.z<0.||tap.z>3.75)continue;
      vec2 tc=viewport(tap.xy), cp=perspective(tc);
      if(cp.y<1161.||photo(cp).a<.24||abs(cp.x-642.)>635.) continue;
      float z=max(.005,(cp.y-1157.)/757.);
      vec2 r=(pt-cp)/vec2(.61+.59*z,.125+.50*z);
      float l=length(r), a=tap.z, w=l-a*175.;
      float k=sin(w*.215+.75*A.x+.25*B.y)*exp(-w*w/(650.+a*965.)-a*1.18)*smoothstep(.0,.075,a)*(1.-smoothstep(2.5,3.75,a));
      shift+=k*r/max(1.,l)*vec2(8.7,6.2);
      strike+=k;
    }
    shift*=cut;
    vec2 u=pt+shift;
    vec3 baseFlow=lo(u,max(.0,log2(2361./max(1.,uHeight))-.38));
    vec3 low=lo(u,2.7);
    vec3 high=baseFlow-low;
    // Fine glints are real brightness differences in the water. Exchange
    // a small fraction with the adjacent wave face as it rolls toward us.
    vec2 alt=u+vec2(3.5,2.4)*(B+C*.61)*(.38+d);
    float lod=max(.0,log2(2361./max(uHeight,1.))-.4);
    vec3 micro=lo(alt,lod).rgb-lo(alt,max(1.88,lod+.2));
    float tilt=(A.y*.064+B.x*.05+C.y*.03+D.x*.013)*strength;
    float form=.15+.11*B.y;
    vec3 motion=baseFlow+form*(micro-(baseFlow-lo(u,max(1.88,lod+.2))))+high*tilt*1.8;
    motion+=vec3(.47,.77,.92)*(tilt*(.2+.68*d)+strike*.084);
    motion+=vec3(-.009,.021,.023)*smoothstep(.14,.78,d)*(.35+low.g);
    motion*=vec3(.954,.989,1.007);
    return mix(base.rgb,motion,smoothstep(.0,.14,base.a));
  }
  void main(){
    vec2 uv=viewport(st),p=perspective(uv);
    vec4 base=texture(panorama,uv,-.32);
    vec3 rgb=base.rgb;
    if(base.a>.001&&p.y>1157.&&abs(p.x-642.)<641.)rgb=sea(uv,p,base);
    float black=smoothstep(.05,.5,rgb.g);
    rgb+=grain(gl_FragCoord.xy)*mix(.007,.004,black);
    outColor=vec4(clamp(rgb,0.,1.),1.);
  }`;

  scenes.cave=function(canvas){
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl) throw Error('WebGL 2 is required for the panoramic cave.');
    function program(fragment){
      const prg=gl.createProgram();
      for(const [t,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fragment]]){
        const s=gl.createShader(t);
        gl.shaderSource(s,src);gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(prg,s);gl.deleteShader(s);
      }
      gl.linkProgram(prg);
      if(!gl.getProgramParameter(prg,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prg));
      return prg;
    }
    const textures=[];
    function tex(unit,src,w,h,wrap=gl.CLAMP_TO_EDGE){
      const x=gl.createTexture();textures.push(x);gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,x);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,src);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap);
      if(src)gl.generateMipmap(gl.TEXTURE_2D);return x;
    }
    tex(0,original(window.TideAssets.cave),w,h);
    tex(1,packets(),256,256,gl.REPEAT);
    // The closed rock surface is baked once, independently of the rendered
    // sea. No camera drift or current can affect any pixel of the rock face.
    const W=4096,H=2304;
    const panoramaBytes=(function readPanorama(bitmap) {
  if(!bitmap || (bitmap.naturalWidth||bitmap.width)!==4096 || (bitmap.naturalHeight||bitmap.height)!==3072)return null;
  const canvas=document.createElement('canvas');
  canvas.width=4096;canvas.height=3072;
  try {
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    const bytes=ctx.getImageData(0,0,4096,3072).data;
    const count=4096*2304*4;
    for(let a=3,m=count;a<count;a+=12,m+=4) {
      bytes[a]=bytes[m];bytes[a+4]=bytes[m+1];bytes[a+8]=bytes[m+2];
    }
    return new Uint8Array(bytes.buffer,bytes.byteOffset,count);
  } catch(e) {return null;}
  finally {canvas.width=canvas.height=1;}
})(window.TideAssets.caveMap);
    if(panoramaBytes){tex(2,panoramaBytes,W,H);}else{
    const back=tex(2,null,W,H);
    const paint=program(rock);gl.useProgram(paint);
    gl.uniform1i(gl.getUniformLocation(paint,'frame'),0);
    const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,back,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete panorama framebuffer');
    gl.viewport(0,0,W,H);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fbo);gl.deleteProgram(paint);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,back);
    gl.generateMipmap(gl.TEXTURE_2D);
    }
    const prg=program(fs);gl.useProgram(prg);
    const loc=name=>gl.getUniformLocation(prg,name);
    ['frame','surf','panorama'].forEach((name,i)=>gl.uniform1i(loc(name),i));
    const uniforms=['phase','aspect','wind','cursor','taps[0]','uHeight'].map(loc);
    const tapsArray=new Float32Array(15);
    return {
      render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
        gl.viewport(0,0,canvas.width,canvas.height);
        gl.uniform1f(uniforms[0],(((t%20)+20)%20)*Math.PI/10);
        gl.uniform1f(uniforms[1],canvas.width/Math.max(1,canvas.height));
        gl.uniform1f(uniforms[2],wind);gl.uniform2f(uniforms[3],x*depth,y*depth);
        for(let i=0;i<5;i++){
          const tap=taps[taps.length-i-1];
          tapsArray[3*i]=tap?.x??0;tapsArray[3*i+1]=tap?.y??0;tapsArray[3*i+2]=tap?.age??-1;
        }
        gl.uniform3fv(uniforms[4],tapsArray);gl.uniform1f(uniforms[5],canvas.height);
        gl.drawArrays(gl.TRIANGLES,0,3);
      },
      dispose(){for(const tex of textures) gl.deleteTexture(tex);gl.deleteProgram(prg);}
    };
  };
})();

;
/* Coastal lift • local photographic study.  All the coordinates below are
   measured on the supplied 1284 by 2778 still, in native photo pixels. */
(() => {
'use strict';
const PI=Math.PI,TAU=2*PI,S=Math.sin,C=Math.cos;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)), mix=(a,b,u)=>a+u*(b-a);
const smooth=(a,b,x)=>{const u=clamp((x-a)/(b-a));return u*u*(3-2*u)};
const fract=x=>x-Math.floor(x);
function target(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function curve(p,x){
 for(let i=2;i<p.length;i+=2)if(p[i]>=x)return mix(p[i-1],p[i+1],clamp((x-p[i-2])/(p[i]-p[i-2])));
 return p[p.length-1];
}
function photoPlate(im){
 const w=1284,h=2477,c=target(w,h),ctx=c.getContext('2d',{willReadFrequently:true});
 // Read only the picture, inside the border and below all status indicators.
 ctx.drawImage(im,34,116,1224,2360,34,116,1224,2360);
 const frame=ctx.getImageData(0,0,w,h),p=frame.data,src=new Uint8ClampedArray(p);
 const pos=(x,y)=>4*(clamp(Math.round(x),34,1257)+w*clamp(Math.round(y),116,2475));
 // The source and donor regions are always disjoint. The soft shoulders of
 // these patches cross-fade into the undisturbed, adjacent swell or cliff.
 function brush(ax,ay,bx,by,r,source,feather=.41){
   const vx=bx-ax,vy=by-ay,dot=Math.max(.01,vx*vx+vy*vy);
   const i0=Math.max(35,Math.floor(Math.min(ax,bx)-r)),i1=Math.min(1256,Math.ceil(Math.max(ax,bx)+r));
   const j0=Math.floor(Math.min(ay,by)-r),j1=Math.ceil(Math.max(ay,by)+r);
   for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
     const dx=i-ax,dy=j-ay,t=clamp((dx*vx+dy*vy)/dot);
     const dist=Math.hypot(dx-vx*t,dy-vy*t),a=1-smooth(r*(1-feather),r,dist);
     if(!a)continue;
     const [x,y,v=1,f=0]=source(i,j),s=pos(x,y),id=4*(i+j*w);
     for(let k=0;k<3;k++)p[id+k]=mix(p[id+k],src[s+k]*v+f,a);
   }
 }
 function clone(ax,ay,bx,by,r,dx,dy,v=1,f=0,feather=.45){
   brush(ax,ay,bx,by,r,(x,y)=>[x+dx,y+dy,v,f],feather);
 }
 // Retreating birds in the high haze, then those above the dark water.
 clone(875,307,908,293,12,-4,36,1.04);
 clone(63,469,112,456,11,8,29,1.07);
 clone(86,463,129,462,12,-9,26,1.11);
 clone(512,415,557,421,13,9,-32,.97);
 clone(660,537,672,508,16,-36,-9,1.04);
 clone(665,528,680,551,12,-37,-15,1.08);
 clone(570,559,612,589,15,18,-45,.92);
 clone(599,589,662,584,16,-7,27,1.06);
 clone(611,577,615,597,10,5,30,1.15);
 clone(304,594,364,605,12,-4,-30,.97);
 clone(333,604,349,609,9,-9,26,1.1);
 clone(540,618,551,638,11,-29,2,1.04);
 clone(431,702,459,715,16,25,-38,.97);
 clone(448,725,473,724,16,39,-27,1);
 clone(466,729,496,758,16,-53,24,1.05);
 clone(554,764,587,770,10,6,-21,.95);
 clone(562,774,566,769,7,-1,-18,1);
 clone(620,749,638,746,7,0,-17,.94);
 clone(317,870,361,848,11,-32,-25,1);
 clone(447,837,453,844,7,6,-17,1);
 clone(647,980,690,982,11,3,-34,.95);
 clone(688,983,750,1014,14,8,-47,.95);
 clone(805,967,888,978,16,-12,-35,1);
 clone(855,980,943,994,19,6,38,.87);
 clone(1124,949,1254,911,27,-24,-53,.94);
 // Patch the diagonal foreground wing against the shadow of the headland.
 // Here the water's irradiance falls off both towards the left and down.
 brush(188,841,305,892,40,(x,y)=>[x-27,y-82,.85,1],.53);
 brush(278,887,428,953,43,(x,y)=>[x-20,y-120,.71,1],.45);
 brush(382,943,496,1005,51,(x,y)=>[x+46,y-128,.67,1],.52);
 brush(398,999,505,1035,47,(x,y)=>[x+28,y-142,.72],.53);
 // The near bird overlaps two contrasting surfaces on the sunlit ridge.
 // Rebuild the ridge from the adjacent section, following its actual slope.
 brush(1002,403,1069,438,37,(x,y)=>[x+104,y-58,.995],.45);
 brush(1026,437,1077,486,44,(x,y)=>[x+109,y-60,1.01],.43);
 brush(1067,477,1117,505,45,(x,y)=>[x+76,y-81,1.01],.43);
 brush(1088,504,1110,548,57,(x,y)=>[x+78,y-96,.973],.42);
 brush(1062,500,1075,554,38,(x,y)=>[x-109,y+51,1.025],.43);
 brush(991,579,1157,577,38,(x,y)=>[x-123,y+57,.99],.52);
 brush(1068,589,1149,604,47,(x,y)=>[x-134,y+49,1.05],.48);
 brush(1090,613,1153,610,36,(x,y)=>[x-160,y+45,.94],.49);
 brush(1141,573,1188,582,23,(x,y)=>[x+34,y-35,1.02],.49);
 // Feather the crease of the foreground outcrop. Its pixels come from the
 // next outcrop lower in the picture; it has its own depth and wind response.
 brush(191,835,270,872,42,(x,y)=>[x-41,y-126,.79],.50);brush(357,972,517,1013,47,(x,y)=>[x+20,y-201,.64],.49);
 clone(245,893,292,907,30,-61,-154,.77);clone(1184,573,1191,586,25,-21,-81,1.03,0,.72);
 // The upper sky reflection and the dark line of cliffs both continue
 // behind the out-of-focus bird in the foreground of the supplied photo.
 const northern=(x,y)=>{
  const wall=716+.297*(y-116)+8*S(y*.041)+3*S(y*.081);
  if(x>wall)return [839+(x-wall)*.78,329+(y-175)*.48,1.06+.09*S(x*.018)];
  return [Math.min(777,x+11),343+.42*(250-y),1.12+.09*C(.018*x)];
 };
 brush(544,106,628,158,41,northern,.39);
 brush(613,160,730,217,56,northern,.38);
 brush(686,217,833,174,60,northern,.44);
 brush(785,177,997,111,51,northern,.34);
 brush(633,247,745,273,54,northern,.4);
 brush(686,265,795,264,50,northern,.36);
 brush(711,206,764,211,66,northern,.39);
 clone(139,231,168,255,11,16,31,1.09);
 clone(236,158,285,199,16,-23,34,.93);
 clone(282,196,312,229,26,-35,31,.98);
 clone(306,232,322,264,33,49,-38,1.02);
 clone(282,263,345,275,25,-4,51,1.06);
 clone(302,276,337,300,17,-36,26,1.06);
 clone(330,260,398,264,17,13,-30,.92);
 clone(390,266,434,275,13,6,36,1.02);
 clone(1106,159,1134,165,11,-3,23,1.02);
 // The long low pass over the dark part of the sea.
 brush(346,990,383,1041,59,(x,y)=>[x-129,y+161,.96],.42);
 brush(390,1019,496,1040,52,(x,y)=>[x-94,y+156,.96],.41);
 brush(382,1054,534,1068,52,(x,y)=>[x-135,y+164,.96],.38);
 brush(498,1062,574,1082,43,(x,y)=>[x+6,1120+(y-1055)*.48,1.01],.36);
 brush(522,1044,547,1059,31,(x,y)=>[x-123,y+152,.93],.4);
 clone(128,1120,199,1124,17,-6,-47,.99);
 clone(191,1124,255,1141,24,3,61,.99);
 clone(247,1138,276,1144,17,24,47,1.06);
 clone(251,1121,295,1072,25,-37,-71,.92);
 clone(288,1078,323,1044,17,-51,-62,1.01);
 clone(523,1216,578,1221,15,-3,-37,1.02);
 clone(571,1234,623,1242,23,9,-51,.98);
 clone(603,1240,637,1251,24,-17,54,.93);
 clone(628,1249,660,1281,16,-27,30,1);
 clone(138,1327,260,1321,27,5,-86,.96);
 clone(236,1328,304,1341,30,4,65,.97);
 clone(272,1321,307,1256,30,54,-4,.96);
 clone(293,1265,348,1220,23,-72,-48,.98);
 clone(39,1336,59,1322,15,53,-19,.93);
 clone(51,1338,79,1369,16,53,-22,.97);
 clone(53,1486,79,1525,13,38,-29,.98);
 clone(66,1527,110,1499,14,7,-37,.98);
 // Replace the bird crossing the seam between the reef and the meadow
 // with a section of that same seam further along the ridge.
 brush(197,1590,267,1508,31,(x,y)=>[x-112,y-89,.99],.45);
 brush(257,1514,365,1525,45,(x,y)=>[x-85,y-103,.94],.44);
 brush(351,1531,412,1587,44,(x,y)=>[x-118,y+44,.92],.33);
 brush(389,1576,474,1630,45,(x,y)=>[x+106,y-41,.92],.52);
 brush(495,1705,569,1719,26,(x,y)=>[x+123,y-11,1.04],.45);
 brush(518,1712,566,1665,29,(x,y)=>[x+145,y+8,1.04],.45);
 brush(457,1690,537,1709,23,(x,y)=>[x+142,y+13,1.09],.53);
 brush(59,1889,228,1838,33,(x,y)=>[x+176,y-19,.86],.47);
 brush(36,1894,181,1889,37,(x,y)=>[x+190,y+15,.97],.49);
 brush(71,1875,169,1863,39,(x,y)=>[x+142,y-11,.82],.46);
 // Backlit outcrop and the soft shadow behind the dark right wing.
 clone(1018,1132,1112,1164,14,-23,36,1);
 clone(1095,1159,1164,1203,27,7,-66,.95);
 clone(1109,1209,1196,1215,29,17,68,1);
 clone(1189,1207,1257,1228,18,-13,62,1);
 clone(1022,1506,1065,1471,27,57,75,.99);
 clone(1058,1472,1130,1485,35,51,82,.94);
 clone(1113,1475,1192,1489,27,11,-64,.97);
 brush(910,1970,994,1975,67,(x,y)=>[Math.max(734,x-166),y-76,.59],.47);
 brush(997,1979,1239,1933,65,(x,y)=>[x-17,y-182,.69],.48);
 brush(918,2047,1079,2037,80,(x,y)=>[x+103,y+173,.96],.53);
 brush(960,2080,865,2283,54,(x,y)=>[x+136,y+54,.91],.52);
 brush(1123,2439,1258,2430,73,(x,y)=>[x-64,y-139,.72],.53);
 // Isolate the actual rock / ocean boundary. Photo alpha doubles as a
 // material id for the later moving surface, never an overall opacity.
 const coast=[116,713,168,729,232,767,284,816,317,829,348,816,384,799,407,786,431,775,453,753,470,737,485,723,500,722,517,731,531,752,548,767,576,795,587,801,599,781,613,754,627,733,647,697,658,672,681,653,701,645,731,636,751,634,775,641,805,646,844,644,880,644,909,633,939,620,967,616,992,608,1024,596,1060,578,1110,575,1154,535,1218,517,1276,495,1325,469,1370,465,1446,466,1504,507,1556,450,1580,380,1602,356,1633,285,1658,244,1698,150,1729,98,1780,44,1818,31,2476,31];
 const clean=new Uint8ClampedArray(p);
 for(let j=118;j<=2473;j++){
   const edge=curve(coast,j);
   for(let i=35;i<1257;i++){
     const k=(j*w+i)*4;
     const land=smooth(-5,6,i-edge),green=smooth(1,23,p[k+1]-p[k+2])*smooth(9,90,p[k+1]);
     const ac=.15+.19*green;
     for(let m=0;m<3;m++)p[k+m]=clean[k+m]+ac*(clean[k+m]-.25*(clean[k+m-4]+clean[k+m+4]+clean[k+m-w*4]+clean[k+m+w*4]));
     p[k+3]=Math.round(127.5*land*(1+green));
   }
 }
 return {frame,source:c};
}

const scenicVS=`#version 300 es
precision highp float;
out vec2 vScreen;
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(p*2.-1.,0.,1.);
 vScreen=vec2(p.x,1.-p.y);
}`;
const panoFS=`#version 300 es
precision highp float;
in vec2 vScreen;
uniform sampler2D photo;
out vec4 outColor;
vec4 readAt(vec2 p){return texture(photo,clamp(p,vec2(36.,119.),vec2(1255.,2473.))/vec2(1284.,2477.));}
float sat(float x){return clamp(x,0.,1.);}
float hash(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float noise(vec2 p){
 vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
float cloud(vec2 p){
 return noise(p)*.48+noise(p*2.12+18.1)*.26+noise(p*4.36+86.)*.15+noise(p*8.94+45.)*.075+noise(p*17.1+1.)*.035;
}
vec3 sampleSea(vec2 p){
 vec2 q=p/vec2(308.,147.);
 vec2 cell=floor(q),f=fract(q),w=smoothstep(vec2(.14),vec2(.86),f);
 vec3 sum=vec3(0.);
 for(int j=0;j<2;j++)for(int i=0;i<2;i++){
   vec2 off=vec2(i,j),g=cell+off,v=f-off;
   vec2 t=vec2(310.,483.)+vec2(hash(g+13.),hash(g+21.))*vec2(99.,83.);
   vec2 local=v*vec2(239.,127.);
   local.y+=local.x*(hash(g+31.)-.5)*.18;
   vec2 uv=t+local;
   vec3 s=readAt(uv).rgb;
   vec3 slow=(readAt(uv+vec2(-7.,12.)).rgb+readAt(uv+vec2(12.,-19.)).rgb+readAt(uv+vec2(-24.,-8.)).rgb+readAt(uv+vec2(23.,15.)).rgb)*.25;
   vec3 high=(s-slow)*.92+vec3(.053*(noise(uv*.022)-.5));
   sum+=high*(i==0?1.-w.x:w.x)*(j==0?1.-w.y:w.y);
 }
 return sum;
}
vec3 ocean(vec2 p){
 float x=p.x,y=p.y;
 float horizon=smoothstep(-40.,655.,y);
 float h=1.-smoothstep(170.,1740.,y+.19*min(0.,x));
 float slope=cloud(vec2(x*.002,y*.004+3.));
 float slope2=cloud(vec2(x*.005,y*.016+.7));
 float variation=.61*slope+.39*slope2;
 float glint=exp(-pow(abs(x+1240.+y*.29+160.*(slope-.5))/560.,2.))*h;
 vec3 deep=mix(vec3(.014,.025,.037),vec3(.042,.069,.101),h);
 vec3 col=deep+vec3(.154,.184,.21)*pow(1.-horizon,1.84)+vec3(.027,.041,.058)*h;
 col+=vec3(.21,.248,.27)*glint*(.42+variation);
 col*=.70+.57*variation;col*=1.-.37*smoothstep(-520.,170.,x)*smoothstep(550.,1190.,y);
 vec2 advect=p+vec2(33.*slope,42.*slope+10.*slope2);
 vec3 hi=sampleSea(advect);
 col+=hi*(.12+.74*h+.48*glint);
 return max(vec3(.008,.015,.021),col);
}
// Overlapping, irregularly oriented samples of the lit meadow, the smaller
// granite ribs on the crest and the shadowed rock face. There is no reflected
// copy of the scene and no single stretched strip along the border.
vec3 material(vec2 p,int type){
 vec2 period=type==0?vec2(237.,159.):vec2(175.,193.);
 vec2 q=p/period;vec2 cell=floor(q),f=fract(q),w=smoothstep(vec2(.13),vec2(.87),f);
 vec3 result=vec3(0.);
 for(int j=0;j<2;j++)for(int i=0;i<2;i++){
   vec2 edge=vec2(i,j),g=cell+edge,delta=(f-edge)*period;
   float a=(hash(g+1.4)-.5)*.53,c=cos(a),s=sin(a);
   vec2 d=mat2(c,-s,s,c)*delta;
   vec2 uv;
   if(type==0){
    uv=vec2(705.,1697.)+vec2(hash(g+2.1)-.5,hash(g+3.6)-.5)*vec2(105.,147.)+d*.83;
   }else{
    uv=vec2(781.,839.)+vec2(hash(g+2.1)-.5,hash(g+3.6)-.5)*vec2(65.,76.)+d*.63;
   }
   vec3 b=readAt(uv).rgb;
   vec3 low=(readAt(uv+vec2(12.,-15.)).rgb+readAt(uv+vec2(-27.,12.)).rgb+readAt(uv+vec2(17.,21.)).rgb+readAt(uv+vec2(-9.,-23.)).rgb)*.25;
   vec3 high=(b-low);
   vec3 hn=type==0?vec3(.46,.537,.253)+high*1.27+(low-vec3(.435,.51,.242))*.36
                  :mix(b,b+.36*high,.7);
   result+=hn*(i==0?1.-w.x:w.x)*(j==0?1.-w.y:w.y);
 }
 return result;
}
vec3 meadow(vec2 p,float direct,float shadow){
 vec2 ang=vec2(.883*p.x-.469*p.y,.469*p.x+.883*p.y);
 float n1=cloud(ang*vec2(.0024,.0069)+1.3);
 float n2=cloud(ang*vec2(.0065,.032)+3.13);
 float n3=noise(ang*vec2(.021,.085));
 vec2 xy=p*vec2(.93,.89)+vec2(29.*n1+8.*n2,25.*n1+7.*n2);
 vec3 grass=material(xy,0);
 float light=direct*(.37+.90*n1+.35*n2+.1*n3);
 float occlusion=.22+.78*smoothstep(.13,.6,.57*n1+.32*n2+.11*n3);
 vec3 shaded=grass*vec3(.057,.104,.085)*(.4+1.22*n1)+vec3(.009,.014,.015);
 vec3 sun=(grass*vec3(1.23,1.2,1.37)+vec3(.063,.063,.045))*light*occlusion;
 return mix(shaded,sun,shadow);
}
vec4 hillside(vec2 p){
 float x=p.x,y=p.y;
 vec2 f=vec2(x,.88*y+.47*x);
 float broad=cloud(f*vec2(.0032,.0078));
 float fine=cloud(f*vec2(.015,.037));
 float s=(broad-.5)*210.+(fine-.5)*58.;
 float path=x-1040.;
 float top=y+.415*path-475.+s;
 float edge=y+.276*path-674.+s*.96;
 float valley=y+.445*path-1123.+1.53*s;
 float near=y+.235*path-1450.+.66*s+62.*sin(.005*p.x-.3);
 float shadow=1.-smoothstep(1320.,2130.,y+path*.147+s);
 float lit=1.-smoothstep(340.,875.,y+path*.092+s);
 
 vec3 high=meadow(p+vec2(97.,-186.),.80+.19*lit,.27+.69*lit);
 vec3 dark=material(p*vec2(.69,.73)+vec2(44.*broad+6.*fine,20.*broad),1);
 float moss=smoothstep(.068,.215,dark.g);
 float grain=cloud(vec2(.021*p.x+.006*p.y,.008*p.y+.03*broad));
 vec3 stone=vec3(.054,.078,.092)*(.51+.86*grain+.24*fine);
 dark=mix(dark*vec3(.65,.73,.81)+vec3(.014,.021,.026),stone,moss*.97);
 dark*=.86+.24*broad;
 vec3 topSoil=mix(dark,high,.23+.77*smoothstep(-173.,13.,top));
 float lip=(1.-smoothstep(-54.,28.,edge))*(.7+.3*smoothstep(.23,.66,broad));
 vec3 cliff=mix(dark*.86,topSoil,lip);
 vec3 shoulder=meadow(p+vec2(-118.,188.),.64+.235*shadow,.68*shadow);
 float middle=smoothstep(-45.,113.,valley)*(1.-smoothstep(-135.,54.,near));
 vec3 back=mix(cliff,shoulder,middle);
 float shade=1.-smoothstep(1130.,2090.,y+.36*path+1.3*s);
 vec3 front=meadow(p,.40+.57*shadow,.15+.82*shadow);
 vec3 outcrop=mix(back,front,smoothstep(-38.,62.,near));
 outcrop*=.82+.21*shadow;
 return vec4(outcrop,.5+.5*smoothstep(.025,.26,outcrop.g-outcrop.b));
}
void main(){
 // The entire useful vertical narrative is centred in the panoramic plate.
 vec2 p=vec2(vScreen.x*4096.-1432.,(1.-vScreen.y)*2304.+144.);
 vec4 original=readAt(p);
 float a=cloud(p*vec2(.009,.017));
 float jag=(a-.5)*114.;
 float x=p.x,y=p.y;
 vec4 col=original;
 if(x<320.){
   vec3 sea=ocean(p);
   float coast=1815.-.584*x+34.*sin(x*.007-.3)+jag*.78;
   float edge=y-coast;
   vec3 grass=meadow(p,.63,.7*(1.-smoothstep(1680.,2210.,y-.19*x+jag)));
   vec3 cut=material(p*.61,1)*vec3(.75,.86,.74);
   vec3 land=mix(cut,grass,smoothstep(-37.,47.,edge));
   vec4 ext=vec4(mix(sea,land,smoothstep(-25.,9.,edge)),.5*smoothstep(-25.,8.,edge)+.5*smoothstep(2.,77.,edge));
   float blend=smoothstep(47.,281.,x+jag*.47);
   col=mix(ext,original,blend);
 }
 if(x>-110.&&x<612.&&y>738.&&y<1777.){
   float limit=mix(609.,428.,smoothstep(856.,1449.,y))-323.*smoothstep(1465.,1736.,y);
   float take=(1.-smoothstep(limit-100.,limit+13.,x+jag*.23))*smoothstep(736.,978.,y)*(1.-smoothstep(1580.,1775.,y))*smoothstep(-100.,50.,x);
   vec3 clean=mix(ocean(p)*.78,vec3(.018,.029,.038)+vec3(.017,.019,.023)*a,smoothstep(970.,1450.,y));
   col=mix(col,vec4(clean,0.),take);
 }
 if(x>140.&&x<487.&&y>1390.&&y<1666.){
   float end=1714.-.352*x+3.*sin(.043*x)+2.*sin(.14*x);
   float f=smoothstep(140.,192.,x)*(1.-smoothstep(429.,479.,x))*smoothstep(1400.,1468.,y)*(1.-smoothstep(end-18.,end-2.,y));
   vec3 w=vec3(.015,.021,.033)+vec3(.018,.022,.024)*a;
   col=mix(col,vec4(w,0.),f);
 }
 if(x>358.){
   float g=1.-smoothstep(227.,1410.,y);
   float start=clamp(1202.-.343*y+58.*sin(y*.0081+1.47),417.,1048.);float end=min(1249.,start+293.);float blend=smoothstep(start,end,x+jag*.75+35.*sin(.017*y));
   col=mix(col,hillside(p),blend);
 }
 outColor=col;
}`;
const scenicFS=`#version 300 es
precision highp float;
in vec2 vScreen;
uniform sampler2D uPlate;
uniform vec4 uFrame;
uniform vec4 uWeather;
uniform vec4 uCrop;
uniform vec3 uRing[4];
out vec4 outColor;
vec4 plate(vec2 p){return texture(uPlate,p/vec2(4096.,2304.));}
void main(){
 float u=uFrame.z,wind=uFrame.w;
 vec2 cam=uWeather.xy*uWeather.z;
 vec2 pic=uCrop.xy+vScreen*uCrop.zw;
 vec2 p=pic-cam*vec2(1.9,1.1);
 vec4 still=plate(p);
 float sea=1.-smoothstep(.012,.42,still.a);
 vec3 lit=still.rgb;
 if(sea>.001){
   float a=dot(p,vec2(.012,.063)) - 3.*u + 1.1*sin(.013*p.x+.031*p.y-2.*u);
   float b=dot(p,vec2(-.026,.126))-5.*u+.77*sin(.061*p.y+.012*p.x-3.*u);
   float d=dot(p,vec2(.047,.286))-8.*u+1.66*sin(.044*p.x-.088*p.y+3.*u);
   float f=dot(p,vec2(.108,.55))-12.*u+1.32*sin(.035*p.x-.042*p.y-5.*u);
   float s=sin(a),v=sin(b),j=sin(d),r=sin(f);
   vec2 flow=vec2(2.43*s+1.31*v+.89*j+.44*r,1.11*sin(a+1.2)+.76*v+.51*j+.18*r);
   float ring=0.;
   for(int i=0;i<4;i++){
     vec3 press=uRing[i];if(press.z<=0.)continue;
     vec2 delta=(vScreen-press.xy)*vec2(1.78,1.77);
     float radius=length(delta),q=radius-.225*press.z;
     float push=sin(q*143.)*exp(-130.*q*q-2.04*press.z);
     flow+=4.6*push*delta/max(.001,radius);ring+=push;
   }
   vec2 at=p+flow*sea*wind;
   vec3 water=plate(at).rgb;
   float crest=plate(at+vec2(.56,-1.53)).g-plate(at-vec2(.23,1.82)).g;
   float glint=smoothstep(.016,.106,crest)*smoothstep(.31,.86,.38*j+.35*v+.41*r);
   float scatter=1.+wind*(.019*s+.018*v+.012*j+.017*r)+.045*ring;
   water=water*scatter+vec3(.79,.9,1.)*(glint*.143+.029*ring);
   lit=mix(lit,water,sea);
 }
 float meadow=smoothstep(.51,.926,still.a);
 if(meadow>.01){
   float depth=smoothstep(270.,2070.,p.y);
   float gust=sin(dot(p,vec2(.039,.061))-5.*u+1.31*sin(.023*p.x-.028*p.y-2.*u));
   float second=sin(dot(p,vec2(.132,.092))-8.*u+1.07*sin(p.y*.064-3.*u));
   float blade=sin(dot(p,vec2(.237,.353))-13.*u);
   float bend=wind*(.85+1.35*depth)*(1.06*gust+.41*second+.2*blade);
   vec3 grass=plate(p+vec2(1.01,.42)*bend-cam*vec2(6.5,4.1)*depth).rgb;
   lit=mix(lit,grass,meadow)*(1.+meadow*wind*(.027*gust+.014*second+.007*blade));
 }
 outColor=vec4(lit,1.);
}`;

function program(gl,vs,fs){
 const p=gl.createProgram();
 for(const [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
   const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
   if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));
   gl.attachShader(p,s);gl.deleteShader(s)
 }
 gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return p;
}
function tex(gl,unit,source,mipmap=false){
 const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
 gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,source.width,source.height,0,gl.RGBA,gl.UNSIGNED_BYTE,source.data);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mipmap?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
 if(mipmap)gl.generateMipmap(gl.TEXTURE_2D);
 return t;
}
// BIRD_ART
const feathers=[
 // Every outline is a soft mask on the original photograph.  Shoulder,
 // carpal joint, wingtip, and tail positions are in the same coordinate space.
 {name:'arctic',box:[230,154,210,143],o:[322,267],L:[310,255,299,211,237,160],R:[333,258,373,258,433,274],tail:[288,263],z:.30,
  mask:'M236 160 Q240 160 246 165 L267 178 Q277 185 286 191 Q307 201 316 213 Q325 230 331 251 Q332 257 345 255 Q369 251 383 259 Q401 266 415 270 Q424 273 433.5 273 L432 276.5 Q423 278 398 269 Q369 258 348 262 Q345 263 350 266 Q355 268 352 279 L354 288 Q351 286 349 280 Q340 283 326 282 Q314 281 305 279 L288 271 L279 269 L279 264 L276 260 L302 259 L303 254 L298 253 L298 247 Q291 236 289 224 Q286 214 277 207 L263 195 L259 192 L256 192 L255 188 L251 186 L245 180 L243 175 Z'},
 {name:'dive',box:[425,695,78,68],o:[465,726],L:[462,723,458,708,429,701],R:[468,727,483,734,497,757],tail:[451,726],z:.54,
  mask:'M429 702 Q454 697 465 709 L473 722 Q483 723 489 738 L496 749 L495 753 L497 757 L493 757 L477 739 L471 733 Q458 738 449 725 L457 723 Q456 715 450 713 Z'},
 {name:'bank',box:[138,1210,217,156],o:[271,1327],L:[261,1321,224,1320,145,1329],R:[279,1322,292,1264,347,1217],tail:[272,1350],z:.37,matte:1,
  mask:'M151 1327 Q178 1319 209 1315 Q226 1308 241 1313 Q251 1306 261 1309 Q269 1274 289 1255 L330 1234 Q339 1233 336 1243 L333 1256 L310 1281 L293 1324 Q315 1329 318 1335 L312 1335 L313 1341 L307 1343 L308 1348 L298 1351 L299 1355 Q272 1362 242 1351 L260 1337 L237 1333 L219 1337 L203 1334 L205 1337 L191 1334 L183 1339 L158 1334 L157 1333 Z'},
 {name:'soar',box:[1010,1453,192,64],o:[1099,1480],L:[1082,1476,1054,1474,1018,1509],R:[1111,1472,1139,1464,1196,1493],tail:[1113,1498],z:.24,matte:1,
  mask:'M1018 1513 Q1016 1499 1037 1483 Q1045 1465 1063 1466 L1082 1468 Q1080 1455 1088 1458 Q1106 1467 1116 1464 Q1134 1457 1148 1462 Q1173 1474 1196 1492 L1193 1492 L1173 1487 L1155 1484 L1121 1481 L1116 1487 L1133 1497 L1122 1499 L1120 1502 L1105 1500 L1080 1488 L1089 1484 Q1067 1486 1058 1496 L1040 1501 L1048 1489 Q1037 1491 1031 1502 L1026 1502 L1025 1512 Z'},
 {name:'climb',box:[119,1037,210,123],o:[246,1138],L:[234,1131,199,1122,126,1121],R:[249,1127,271,1093,325,1043],tail:[219,1139],z:.42,matte:1,
  mask:'M126 1120 Q151 1124 173 1119 Q200 1115 212 1121 L231 1127 L238 1126 Q251 1115 260 1092 L288 1073 Q305 1065 312 1062 Q314 1063 308 1071 Q304 1081 276 1108 L274 1111 L259 1133 Q270 1136 270 1146 Q251 1159 232 1147 L219 1141 L206 1140 L229 1136 Q205 1125 179 1126 Q142 1127 126 1120'},
 {name:'sweep',box:[515,1209,151,79],o:[599,1246],L:[594,1239,577,1222,520,1217],R:[605,1241,635,1244,660,1282],tail:[618,1255],z:.42,
  mask:'M521 1217 Q550 1210 575 1217 Q590 1221 600 1233 L626 1238 Q657 1243 660 1282 L652 1281 L644 1268 L647 1270 Q638 1250 614 1246 L623 1256 Q603 1266 571 1242 L574 1239 L586 1237 Q577 1218 521 1219 Z'},
 {name:'arch',box:[642,972,119,50],o:[704,997],L:[701,995,691,985,648,981],R:[708,997,724,998,755,1017],tail:[711,1004],z:.35,
  mask:'M648 981 Q688 975 699 986 L709 994 L722 995 Q739 1000 755 1017 Q735 1004 710 998 L718 1006 L700 1003 L697 1006 L699 1000 Q687 1000 697 995 Q694 980 648 982 Z'},
 {name:'cross',box:[300,588,74,27],o:[341,603],L:[337,600,328,596,303,594],R:[344,600,353,600,368,607],tail:[331,604],z:.34,
  mask:'M303 594 Q331 591 342 599 Q352 595 368 607 L354 602 Q344 601 350 609 L341 610 L330 605 L336 603 Q325 595 303 595 Z'},
 {name:'gale',box:[565,553,104,50],o:[610,591],L:[605,587,596,569,570,558],R:[613,589,625,582,663,585],tail:[599,590],z:.24,
  mask:'M569 558 Q601 564 611 583 Q632 576 663 586 Q620 580 616 594 L614 598 Q609 600 607 595 L596 591 L598 583 Q597 569 569 559 Z'},
 {name:'sun',box:[1013,1129,245,106],o:[1166,1207],L:[1159,1200,1122,1164,1018,1132],R:[1180,1206,1219,1210,1257,1229],tail:[1128,1215],z:.44,
  mask:'M1018 1132 Q1044 1142 1095 1155 Q1145 1170 1162 1195 L1187 1198 Q1194 1203 1208 1203 Q1229 1208 1257 1230 L1254 1230 Q1229 1214 1208 1214 L1190 1213 L1196 1229 L1187 1225 Q1175 1233 1148 1223 Q1132 1220 1108 1201 Q1123 1206 1143 1203 Q1125 1173 1096 1162 Q1067 1155 1018 1132 Z'}
];
function makeMatte(source,b){
 const [x,y,w,h]=b.box,c=target(w,h),g=c.getContext('2d',{willReadFrequently:true});
 g.drawImage(source,x,y,w,h,0,0,w,h);
 const pic=g.getImageData(0,0,w,h),d=pic.data;
 g.clearRect(0,0,w,h);g.translate(-x,-y);g.fillStyle='#fff';g.fill(new Path2D(b.mask));
 const mask=g.getImageData(0,0,w,h).data;
 for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
   const k=4*(j*w+i),a=(4*mask[k+3]+mask[k-1]+mask[k+7]+mask[k+3-w*4]+mask[k+3+w*4])/2040;
   let cover=a;
   if(b.matte)cover*=smooth(11,46,d[k+1]);
   if(b.name==='dive')cover*=smooth(29,77,d[k+1]);
   if(b.name==='soar'&&d[k+1]>d[k+2]-3){const gray=(d[k]+d[k+1]*2+d[k+2])/4; d[k]=gray*.924;d[k+1]=gray*.981;d[k+2]=gray*1.064;}
   if(b.name==='sun'){
     if(i<91)cover*=smooth(113,209,d[k+2]);
     const v=d[k]*.22+d[k+1]*.63+d[k+2]*.15;
     if(d[k+1]>d[k+2]+4){d[k]=v*.971;d[k+1]=v*.998;d[k+2]=v*1.02;}
   }
   d[k+3]=255*cover;
   for(let m=0;m<3;m++)d[k+m]=d[k+m]*cover;
 }
 for(let i=0;i<w;i++)for(let m=0;m<4;m++)d[i*4+m]=d[((h-1)*w+i)*4+m]=0;
 for(let j=0;j<h;j++)for(let m=0;m<4;m++)d[(j*w)*4+m]=d[(j*w+w-1)*4+m]=0;
 c.width=c.height=1;return pic;
}
const birdVS=`#version 300 es
precision highp float;
layout(location=0) in vec2 p0;
layout(location=1) in vec2 uv;
layout(location=2) in vec2 shoulder;
layout(location=3) in vec2 wrist;
layout(location=4) in vec4 rig;
uniform vec4 uPose;
uniform vec4 uFlight;
uniform vec4 uWing;
out vec2 texCoord;
out float light;
vec3 swing(vec3 v,vec3 a,float theta){
 float c=cos(theta),s=sin(theta);
 return v*c+cross(a,v)*s+a*dot(a,v)*(1.-c);
}
void main(){
 float side=rig.x,amount=rig.y,hand=rig.z,tail=rig.w;
 float tilt=uWing.w;
 vec3 p=vec3(p0,(p0.x-shoulder.x)*tilt*amount+tail*4.);
 vec3 S=vec3(shoulder,0.),W=vec3(wrist,(wrist.x-shoulder.x)*tilt);
 vec3 axis=normalize(vec3(-tilt,0.,1.))*side;
 float a=amount*(uWing.x+side*uWing.z);
 p=W+swing(p-W,axis,hand*uWing.y);
 p=S+swing(p-S,axis,a);
 p.y+=tail*uWing.z*8.;
 p=swing(p,vec3(0,1,0),uFlight.y);
 p=swing(p,vec3(0,0,1),uFlight.x);
 p.xy*=1.+p.z*uFlight.w;
 vec2 at=uPose.xy+p.xy*uPose.zw;
 gl_Position=vec4(at*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
 texCoord=uv;
 light=uFlight.z*(1.-.09*sin(a)*amount-.065*sin(uWing.y)*hand);
}`;
const birdFS=`#version 300 es
precision highp float;
uniform sampler2D uBird;
in vec2 texCoord;
in float light;
out vec4 outColor;
void main(){
 vec4 b=texture(uBird,texCoord);
 outColor=vec4(min(b.rgb*light,vec3(b.a)),b.a);
}`;
function rigBird(gl,source,b){
 const texture=tex(gl,2,makeMatte(source,b),true);
 const [x,y,w,h]=b.box,[cx,cy]=b.o;
 const nx=Math.max(15,Math.ceil(w/3)),ny=Math.max(9,Math.ceil(h/3));
 const data=[],faces=[];
 for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
   const u=i/nx,v=j/ny,px=x+u*w,py=y+v*h;
   function weight(a){
     const dx=a[4]-a[0],dy=a[5]-a[1],r=Math.hypot(dx,dy);
     const dot=((px-a[0])*dx+(py-a[1])*dy)/(r*r);
     const dist=Math.abs((px-a[0])*dy-(py-a[1])*dx)/r;
     const qx=a[4]-a[2],qy=a[5]-a[3],sq=qx*qx+qy*qy;
     const hand=((px-a[2])*qx+(py-a[3])*qy)/sq;
     return [smooth(-.021,.21,dot)*(1-smooth(.23,.45,dist/r)),smooth(-.08,.28,hand)];
   }
   const l=weight(b.L),r=weight(b.R),side=l[0]>r[0]?-1:1,k=side<0?l:r,a=side<0?b.L:b.R;
   const tail=(1-smooth(.03,.2,Math.hypot(px-b.tail[0],py-b.tail[1])/w))*(1-k[0]);
   data.push(px-cx,py-cy,u,v,a[0]-cx,a[1]-cy,a[2]-cx,a[3]-cy,side,k[0],k[0]*k[1],tail);
   if(i<nx&&j<ny){const off=j*(nx+1)+i;faces.push(off,off+1,off+nx+2,off,off+nx+2,off+nx+1)}
 }
 const vao=gl.createVertexArray();gl.bindVertexArray(vao);
 const vb=gl.createBuffer(),ib=gl.createBuffer();
 gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(faces),gl.STATIC_DRAW);
 for(let i=0;i<5;i++){gl.vertexAttribPointer(i,i===4?4:2,gl.FLOAT,false,48,i*8);gl.enableVertexAttribArray(i)}
 gl.bindVertexArray(null);return {texture,vao,vb,ib,n:faces.length};
}
// Each passage follows a separate updraft. The whole trajectory closes in
// 20 s; the off-screen gap leaves enough room for the entire raised wing.
const passages=[
 [7,0.178,0.159,0.031,1,0.05121,4.88841,0.14,1],
 [6,0.83002,0.1,0.035,-1,0.06745,3.16693,0.1,1],
 [8,0.36614,0.1286,0.039,1,0.07543,-0.43624,-0.19,1],
 [3,-0.036,0.91,0.034,-1,0.04595,4.11968,-0.11,1],
 [7,0.265,0.689,0.030,1,0.05814,3.88812,-0.18,1],
 [5,0.61499,0.91,0.044,-1,0.04539,-0.99498,-0.36,1],
 [4,0.90399,0.48536,0.049,1,0.06734,3.81415,-0.13,1],
 [7,0.73225,0.70244,0.042,-1,0.05571,6.74917,-0.18,1],
 [8,0.118,0.409,0.044,-1,0.057,1.691,0.24,1],
 [1,0.42462,0.56814,0.065,1,0.06892,6.04801,-0.11,1],
 [6,0.65721,0.6203,0.084,1,0.10722,2.05229,-0.32,1],
 [3,0.61015,0.1,0.093,-1,0.05446,7.23164,0.22,1],
 [4,0.135,0.86,0.117,1,0.066,2.1,-0.09,2],
 [9,0.8,0.54,0.145,1,0.095,5.4,0.02,2],
 [0,0.326,0.335,0.176,1,0.102,2.6,-0.12,2],
 [2,-0.13496,0.80916,0.171,-1,0.16053,-0.80043,0.21,2],
 [5,1.2711,0.27627,0.155,-1,0.13916,5.2383,0.18,2]
];
function buildBirds(gl,src){
 const p=program(gl,birdVS,birdFS),portraits=feathers.map(b=>rigBird(gl,src,b));
 const U=['uPose','uFlight','uWing','uBird'].map(n=>gl.getUniformLocation(p,n));
 gl.useProgram(p);gl.uniform1i(U[3],2);
 function draw(w,h,u,x,y,depth,wind,taps){
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(p);gl.activeTexture(gl.TEXTURE2);
  const v=u-.75*TAU/20;
  for(let i=0;i<passages.length;i++){
   const [id,xx,yy,span,dir,amp,ph,angle,crossings]=passages[i],b=feathers[id],art=portraits[id];
   const z=Math.min(1.3,span*5.75),margin=span*.94+.028,interval=1+2*margin;
   const travel=v*crossings,gate=fract((xx+margin)/interval+dir*(travel+.082*(S(v*2+ph)-S(ph)))/TAU);
   let px=gate*interval-margin+.025*x*z*depth;
   let py=yy+amp*(.77*(S(travel+ph)-S(ph))+.33*(C(2*travel+ph)-C(ph)))+.034*y*z*depth;
   if(px<-.91*span||px>1+.91*span)continue;
   let alarm=0;
   for(const tap of taps){
    if(tap.age<0||tap.age>2.7)continue;
    const dx=px-tap.x,dy=(py-tap.y)*h/w,dist=Math.hypot(dx,dy),k=S(PI*tap.age/2.7)*Math.exp(-6.8*dist);
    px+=.042*k*dx/Math.max(.01,dist);py-=.129*k;alarm=Math.max(alarm,k)
   }
   const cycle=(31+(i*7)%14)*v+ph*4.76+.52*S(3*v+ph);
   const effort=.07+.69*smooth(.39,.88,S((3+i%3)*v+ph*4.32+.37*S(3*v+ph)))+.31*alarm;
   const beat=(.36*S(cycle)+.041*S(2*cycle-.4))*effort;
   const lift=(.26*S(cycle-.85)+.019*C(2*cycle))*effort;
   const lean=angle+.175*(S(travel+1.2*ph)-S(1.2*ph))+.075*S(3*v+ph)+.018*S(cycle)*effort;
   const yaw=.205*S(travel-2*ph)+.068*S(2*v+ph);
   const scale=span*Math.min(w,1.95*h)*(1+.114*S(travel+ph*.84))/b.box[2];
   const flip=([2,3,5].includes(id)?-1:1)*dir;
   const light=.93+.058*C(travel+ph)+.018*z;
   py+=.023*span*effort*S(cycle+.8);
   gl.bindTexture(gl.TEXTURE_2D,art.texture);gl.bindVertexArray(art.vao);
   gl.uniform4f(U[0],px,py,scale*flip/w,scale/h);
   gl.uniform4f(U[1],lean,yaw,light,.025/b.box[2]);
   gl.uniform4f(U[2],beat+.024*S(4*v+ph),lift+.041*C(4*v+ph),.039*S(travel+ph)*wind,b.z);
   gl.drawElements(gl.TRIANGLES,art.n,gl.UNSIGNED_SHORT,0);
  }
  gl.bindVertexArray(null);gl.disable(gl.BLEND);
 }
 return {draw,free(){for(const a of portraits){gl.deleteTexture(a.texture);gl.deleteVertexArray(a.vao);gl.deleteBuffer(a.vb);gl.deleteBuffer(a.ib)}gl.deleteProgram(p)}};
}

(window.TideScenes ||= {}).gulls=function(canvas){
 const gl=canvas.getContext('webgl2',{alpha:false,depth:false,stencil:false,antialias:false,preserveDrawingBuffer:true});
 if(!gl)throw new Error('The Atlantic scene requires WebGL 2.');
 
 const fastGulls=window.TideAssets.gullsColor && window.TideAssets.gullsSurface;
 const base=program(gl,scenicVS,scenicFS);
 function rawPhoto(){
  const source=target(1284,2477);
  source.getContext('2d',{willReadFrequently:true}).drawImage(window.TideAssets.gulls,34,116,1224,2360,34,116,1224,2360);
  return {source};
 }
 function channel(unit,im){
  const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  return t;
 }
 const asset=fastGulls?rawPhoto():photoPlate(window.TideAssets.gulls);
 const surface=fastGulls?channel(3,window.TideAssets.gullsSurface):null;
 const image=fastGulls?channel(0,window.TideAssets.gullsColor):tex(gl,0,asset.frame);
 const bake=program(gl,scenicVS,fastGulls?"#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nuniform sampler2D photo;\nuniform sampler2D surface;\nout vec4 outColor;\nvoid main(){\n ivec2 p=ivec2(gl_FragCoord.xy);\n outColor=vec4(texelFetch(photo,p,0).rgb,texelFetch(surface,p,0).r);\n}":panoFS),plate=gl.createTexture(),fbo=gl.createFramebuffer();
 gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,plate);
 gl.texStorage2D(gl.TEXTURE_2D,13,gl.RGBA8,4096,2304);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,plate,0);
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('Panoramic photo layer unavailable.');
 gl.viewport(0,0,4096,2304);gl.useProgram(bake);gl.uniform1i(gl.getUniformLocation(bake,'photo'),0);if(fastGulls)gl.uniform1i(gl.getUniformLocation(bake,'surface'),3);gl.drawArrays(gl.TRIANGLES,0,3);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.generateMipmap(gl.TEXTURE_2D);gl.deleteFramebuffer(fbo);gl.deleteProgram(bake);gl.deleteTexture(image);if(surface)gl.deleteTexture(surface);
 const L=n=>gl.getUniformLocation(base,n);
 gl.useProgram(base);gl.uniform1i(L('uPlate'),1);
 const U=['uFrame','uWeather','uCrop','uRing[0]'].map(L);
 const birds=buildBirds(gl,asset.source);asset.source.width=asset.source.height=1;asset.frame=asset.source=null;
 const rings=new Float32Array(12);
 return {render({t=.75,x=0,y=0,depth=1,taps=[],wind=1}={}){
   const w=canvas.width,h=canvas.height;if(!w||!h)return;
   const u=TAU*fract(t/20),rate=clamp(wind,.1,2),dx=clamp(x,-1,1),dy=clamp(y,-1,1),z=clamp(depth,0,2);
   const cw=Math.min(4032,2268*w/h),ch=Math.min(2268,4032*h/w);
   gl.bindVertexArray(null);gl.viewport(0,0,w,h);gl.disable(gl.BLEND);gl.useProgram(base);
   gl.uniform4f(U[0],w,h,u,rate);gl.uniform4f(U[1],dx,dy,z,0);
   gl.uniform4f(U[2],2048-.5*cw,1152-.5*ch,cw,ch);
   rings.fill(0);
   for(let i=0;i<Math.min(4,taps.length);i++){const k=taps[taps.length-i-1];rings.set([k.x,k.y,k.age],i*3)}
   gl.uniform3fv(U[3],rings);gl.drawArrays(gl.TRIANGLES,0,3);
   birds.draw(w,h,u,dx,dy,z,rate,taps);
 },dispose(){
   birds.free();gl.deleteTexture(plate);gl.deleteProgram(base);
 }};
};
})();

;
/* A wide view of the snowy embankment. All plates and snow profiles are
   sampled locally from the single photograph supplied by the host. */
;(()=>{
'use strict';
const scenes=window.TideScenes=window.TideScenes||{};
const {max,min,round,floor,abs,sqrt,hypot}=Math;
const clamp=(x,a=0,b=1)=>max(a,min(b,x));
function smooth(a,b,x){const u=clamp((x-a)/(b-a));return u*u*(3-2*u)}
const byte=x=>clamp(round(x),0,255);
function rng(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function extract(src){
  // Inner photograph only, excluding both viewer bars, the clock, icons,
  // credits, scrubber and the two narrow gutters on the original capture.
  const c=canvas(1136,2365),g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(src,74,112,1136,2365,0,0,1136,2365);
  const p=g.getImageData(0,0,1136,2365).data;
  c.width=c.height=1;return p;
}
const idx=(x,y)=>((y-112)*1136+(x-74))*4;
function crop(p,x,y,w,h){
  const d=new Uint8Array(w*h*4);
  for(let i=0;i<h;i++)d.set(p.subarray(idx(x,i+y),idx(x,i+y)+w*4),i*w*4);
  return d;
}
// Integral averages exclude luminous moving snow, with a wider footprint
// over empty sky. Glass and metal are kept out of the atmospheric estimate.
function boxTable(rgba,w,h,mask){
  const stride=w+1,s=new Float64Array((h+1)*stride*4);
  let i=0;
  for(let y=0;y<h;y++){
    let r=0,g=0,b=0,n=0;
    for(let x=0;x<w;x++,i+=4){
      const wt=mask(i,x,y);
      r+=rgba[i]*wt;g+=rgba[i+1]*wt;b+=rgba[i+2]*wt;n+=wt;
      const k=((y+1)*stride+x+1)*4;
      s[k]=s[k-stride*4]+r;s[k+1]=s[k+1-stride*4]+g;
      s[k+2]=s[k+2-stride*4]+b;s[k+3]=s[k+3-stride*4]+n;
    }
  }
  return (x,y,dx,dy,a)=>{
    const u=max(0,x-dx),v=max(0,y-dy),e=min(w,x+dx+1),f=min(h,y+dy+1);
    let l=(v*stride+u)*4,m=(v*stride+e)*4,r=(f*stride+u)*4,b=(f*stride+e)*4;
    const count=s[b+3]-s[m+3]-s[r+3]+s[l+3];
    if(count<.1)return false;
    for(let c=0;c<3;c++)a[c]=(s[b+c]-s[m+c]-s[r+c]+s[l+c])/count;
    return true;
  };
}
function skyline(p){
  // An uninterrupted, undistorted exposure from the opposite bank to the ice.
  const w=1058,h=768,src=crop(p,76,916,w,h),a=[0,0,0];
  const hist=boxTable(src,w,331,(i,x,y)=>{
    const l=src[i]*.5+src[i+1]*.5;
    return (1-smooth(54+5*y/330,65+7*y/330,l))*(1-smooth(100,120,src[i+2]));
  });
  for(let y=0;y<333;y++)for(let x=0;x<w;x++){
    const k=4*(y*w+x),f=1-smooth(327,333,y);
    if(!hist(x,min(330,y),11,8,a))continue;
    for(let c=0;c<3;c++)src[k+c]=byte(a[c]*f+src[k+c]*(1-f));
  }
  // A short lens falloff acts in linear light, retaining luminous windows
  // without the hard edges caused by enlargement of the compressed still.
  const blurred=new Uint8Array(src.length);
  const radius=[1,4,7,4,1];
  for(let y=322;y<619;y++)for(let x=0;x<w;x++){
    const k=(y*w+x)*4;
    for(let j=0;j<3;j++){
      let light=0;
      for(let u=-2;u<=2;u++){const v=src[(y*w+clamp(x+u,0,w-1))*4+j];light+=v*v*radius[u+2]}
      blurred[k+j]=byte(sqrt(light/17));
    }
  }
  for(let y=326;y<615;y++)for(let x=0;x<w;x++){
    const k=(y*w+x)*4,fade=.82*(1-smooth(505,610,y))*smooth(326,340,y);
    for(let j=0;j<3;j++){
      let light=0;
      for(let u=-2;u<=2;u++){const v=blurred[k+u*w*4+j];light+=v*v*radius[u+2]}
      src[k+j]=byte(src[k+j]*(1-fade)+sqrt(light/17)*fade);
    }
  }
  return [src,w,h];
}
function fixture(p){
  const L=518,T=210,w=690,h=1450,src=crop(p,L,T,w,h),out=new Uint8Array(src.length);
  const c=canvas(w,h),g=c.getContext('2d',{willReadFrequently:true});g.translate(-L,-T);
  // A small overscan around the real snow cap preserves its uneven silhouette.
  const shape=new Path2D('M874 402 Q884 383 892 360 Q902 340 930 350 L958 359 L976 361 L1001 370 L1022 379 L1045 392 L1064 399 L1086 410 L1104 415 L1126 425 L1147 437 L1167 445 L1188 454 Q1203 458 1203 486 L1199 517 L1193.5 1660 L1136.4 1660 L1139.8 517 L1106 502 L1075 491 L1032 475 L1017 480 L967 461 L925 440 L894 426 Z');
  g.fillStyle='#fff';g.fill(shape);
  const mat=g.getImageData(0,0,w,h).data;c.width=c.height=1;
  // Suppress the bright, in-flight flecks before separating the photographed
  // light field. Two local averages keep the warm colour of the actual lamp.
  const m0=boxTable(src,w,h,(i,x,y)=>mat[i+3]>.5?0:1);
  const v=[0,0,0],m1=boxTable(src,w,h,(i,x,y)=>{
    if(mat[i+3])return 0;
    if(!m0(x,y,6,6,v))return 1;
    const excess=(src[i]+src[i+1]-v[0]-v[1])*.5;
    return 1-.992*smooth(1,22,excess);
  });
  const a=[0,0,0],b=[0,0,0],o=[0,0,0];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const xx=x+L,yy=y+T,k=(y*w+x)*4;
    const dx=xx-962,dy=yy-428;
    const u=dx*.916+dy*.401,v=dy*.916-dx*.401;
    const dist=hypot(max(0,abs(u)-51),v*.95);
    let body=mat[k+3]/255;
    // The exterior of the pole is almost vertical. Preserve the natural
    // rounding and the warm strip reflected in its satin-painted surface.
    if(xx>1075&&yy<517){
      const cap=smooth(-48,-23,src[k]-src[k+2]);
      body*=1.-(1.-cap)*smooth(1075,1125,xx);
    }
    if(yy>523){
      const drift=min(3.06,(yy-523)*.003);
      body=smooth(1138.8-drift,1140.6-drift,xx)*(1-smooth(1197.35-(yy-523)*.0041,1199.15-(yy-523)*.0041,xx));
    }
    if(yy>890&&body<.001)continue;
    for(let j=0;j<3;j++)o[j]=src[k+j];
    // Estimate the surface along the grain of the painted arm or shaft.
    // A trimmed profile rejects isolated airborne glints in the capture.
    if(body>.001&&xx>1026&&(yy>513||xx<1181)&&(yy<1369||yy>1480)){
      const vertical=yy>513&&xx>1136;
      const line=[];
      for(let n=-4;n<=4;n++){
        const ex=vertical?xx:clamp(xx+n*3,76,1207);
        const ey=vertical?yy+n*3:round(yy+n*1.29);
        const k0=idx(ex,ey);line.push([p[k0]+p[k0+1]+.3*p[k0+2],k0]);
      }
      line.sort((a,b)=>a[0]-b[0]);
      const input=o[0]+o[1]+.3*o[2],target=.5*(line[3][0]+line[4][0]);
      const blend=vertical?(.18+.82*smooth(6,38,input-target)):smooth(14,65,input-target)*smooth(1026,1050,xx)*(1-smooth(1165,1181,xx));
      for(let j=0;j<3;j++){
        const d=(p[line[3][1]+j]+p[line[4][1]+j])*.5;
        o[j]+=(d-o[j])*blend;
      }
    }
    // Leave both white emitters, snow on the arm and all glass as exposed.
    const lens=1-smooth(33,54,dist),opaque=max(body,lens);
    if(opaque>.999){
      out[k]=o[0];out[k+1]=o[1];out[k+2]=o[2];out[k+3]=255;continue;
    }
    if(!m1(x,y,6,6,a))for(let j=0;j<3;j++)a[j]=src[k+j];
    if(!m1(x,y,16,16,b))for(let j=0;j<3;j++)b[j]=a[j];
    const broad=smooth(22,105,dist);
    const mask=smooth(218,318,yy)*(1-smooth(675,871,yy))*smooth(542,735,xx)*(1-smooth(1180,1207,xx));
    const skyR=38.5,skyG=50,skyB=99.8;
    const r=(a[0]+(b[0]-a[0])*broad),gr=a[1]+(b[1]-a[1])*broad,bl=a[2]+(b[2]-a[2])*broad;
    const glow=mask*smooth(1,8,r-skyR);
    const softAlpha=clamp((r-skyR)/180)*glow;
    const opacity=opaque+(1-opaque)*softAlpha;
    const value=(val,base)=>max(0,(val-base)*glow+softAlpha*base);
    out[k]=byte(opaque*o[0]+(1-opaque)*value(r,skyR));
    out[k+1]=byte(opaque*o[1]+(1-opaque)*value(gr,skyG));
    out[k+2]=byte(opaque*o[2]+(1-opaque)*value(bl,skyB));
    out[k+3]=byte(opacity*255);
  }
  return [out,w,h];
}
function handrail(p){
  const L=74,T=1600,w=1136,h=877,src=crop(p,L,T,w,h);
  // Follow the individual grain contours along the edge of the real snow.
  // There is no reflection, duplicated post, perspective warp or return rail.
  const tops=new Float32Array(w);let last=2080;
  for(let x=0;x<w;x++){
    const xx=x+L,estimate=xx<1150?2109-.401*xx:1626+.23*(xx-1150);
    let found=last;
    for(let y=max(T,round(estimate)-66);y<min(2152,estimate+65);y++){
      const k=idx(xx,y);
      if(p[k]>111&&p[k+1]>101&&p[k]-p[k+2]>9&&p[k+1136*8]>130){
        const m=k-1136*4,val=p[k]+p[k+1],prior=p[m]+p[m+1];
        found=y-1+clamp((247-prior)/max(1,val-prior));break;
      }
    }
    if(xx>1194)found=max(found,1645.-.18*(xx-1194));
    if(abs(found-last)>18&&x>0)found=last;
    tops[x]=last=found;
  }
  for(let x=0;x<w;x++){
    const h0=tops[x];
    let gate=0,weight=0;
    for(let z=-3;z<=3;z++){
      const d=tops[clamp(x+z,0,w-1)],a=(4-abs(z))*(1-smooth(3.,9.,abs(h0-d)));
      gate+=a*d;weight+=a;
    }
    gate=gate/weight+.53;
    // True subpixel coverage of the snow crest, with the photographed
    // foreground colour just below it extended into its transparent rim.
    const k0=(clamp(Math.ceil(max(h0,gate))+1-T,0,h-1)*w+x)*4;
    for(let y=0;y<=min(h-1,Math.ceil(gate-T+3));y++){
      const k=4*(y*w+x),v=smooth(-1.52,1.58,y+T-gate);
      const m=1-smooth(0,2.5,y+T-gate);
      for(let j=0;j<3;j++)src[k+j]=byte((src[k+j]*(1-m)+src[k0+j]*m)*v);
      src[k+3]=byte(v*255);
    }
  }
  return [src,w,h];
}
function valleySky(p){
  // Low-frequency colour is measured across clean columns of the source.
  // A long field of cloud breaks extends those tones between the exposed banks.
  const w=1200,h=360,a=new Uint8Array(w*h*4),r=rng(441001);
  const noise=Float32Array.from({length:16384},()=>r()-.5);
  function layer(x,y){
    const u=floor(x),v=floor(y),fx=smooth(0,1,x-u),fy=smooth(0,1,y-v);
    const q=(i,j)=>noise[(i&127)+128*(j&127)];
    return (q(u,v)*(1-fx)+q(u+1,v)*fx)*(1-fy)+(q(u,v+1)*(1-fx)+q(u+1,v+1)*fx)*fy;
  }
  for(let y=0;y<h;y++){
    const v=y/h,sy=round(130+1107*v),rgb=[0,0,0];
    let n=0;
    for(let s=-11;s<=11;s+=3)for(let x=79;x<567;x+=7){
      const k=idx(x,sy+s);if(p[k]>57||p[k+1]>65||p[k+2]>111)continue;
      n++;for(let j=0;j<3;j++)rgb[j]+=p[k+j];
    }
    for(let j=0;j<3;j++)rgb[j]/=n||1;
    for(let x=0;x<w;x++){
      const u=x/w,k=4*(x+y*w);
      const slope=v+.084*u+.044*layer(u*3+10,v*3);
      const cloud=.56*layer(u*4.35+15.43,slope*5.8+27.6)+.24*layer(u*10.1+9,slope*12+41)
        +.13*layer(u*22.1,slope*21.1)+.075*layer(u*43,slope*41)+.038*layer(u*93,slope*78);
      const bank=Math.exp(-((v-.92)**2)*10)*(.53+layer(u*4.8+7,17.2));
      const veil=cloud*(16+v*11)+1.95*layer(u*5.1,v*2.5);
      const glow=smooth(.48,.99,v)*bank;
      a[k]=byte(rgb[0]*(.80+.17*v)+veil+12*glow);
      a[k+1]=byte(rgb[1]*(.84+.15*v)+veil+6.2*glow);
      a[k+2]=byte(rgb[2]*(.94+.05*v)+veil*.96+4.8*glow);
      a[k+3]=255;
    }
  }
  return [a,w,h];
}
function peninsula(p){
  // A continuous silhouette of the original, dark left bank. The nearer
  // trees meet the ice lower in the frame than the opposite city does.
  const L=74,T=1374,w=492,h=221,src=crop(p,L,T,w,h);
  const poly=[[74,1442],[118,1441],[145,1438],[162,1443],[179,1431],[207,1417],[227,1423],[251,1423],[270,1436],[291,1439],[315,1432],[326,1423],[346,1425],[363,1441],[389,1452],[414,1456],[435,1462],[455,1458],[477,1441],[490,1441],[506,1464],[528,1473],[565,1489]];
  let j=0;
  for(let x=0;x<w;x++){
    const xx=x+L;
    while(j<poly.length-2&&xx>poly[j+1][0])j++;
    const a=poly[j],b=poly[j+1],guide=a[1]+(b[1]-a[1])*smooth(a[0],b[0],xx);
    for(let y=0;y<h;y++){
      const k=4*(y*w+x),d=y+T-guide;
      const bright=.43*src[k]+.44*src[k+1]+.13*src[k+2];
      const dark=1-smooth(11,37,bright);
      let opacity=max(smooth(4,20,d),smooth(-15,4,d)*dark);
      opacity*=1.-.86*smooth(34,88,bright)*(1-smooth(0,22,d));
      opacity*=1-smooth(1544,1594,y+T);
      opacity*=1-smooth(432,490,x);
      for(let c=0;c<3;c++)src[k+c]=byte(src[k+c]*opacity);
      src[k+3]=byte(255*opacity);
    }
  }
  return [src,w,h];
}
function snowProfiles(p){
  // Uneven ice edges, streaks and three out-of-focus flakes from the photograph.
  const cuts=[
    [918,775,26,16],[1016,813,24,16],[1044,1066,18,16],[918,1006,17,12],
    [735,965,22,14],[972,296,16,12],[945,258,19,14],[744,870,14,12],
    [904,709,18,13],[935,644,18,14],[822,666,17,13],[956,953,18,12],
    [642,796,27,18],[567,912,33,21],[996,1050,29,17],[883,867,27,17],
    [265,956,83,59],[348,205,80,49],[778,372,47,36],[402,658,37,22]
  ];
  const side=48,w=side*5,h=side*4,d=new Uint8Array(w*h);
  for(let a=0;a<cuts.length;a++){
    const [cx,cy,sx,sy]=cuts[a];
    const grey=(x,y)=>{const i=idx(x,y);return .46*p[i]+.46*p[i+1]+.08*p[i+2]};
    const low=[];
    for(let i=-4;i<=4;i++)for(const sign of [-1,1]){
      low.push(grey(round(cx+sx*i/8),round(cy+sy*.48*sign)));
      low.push(grey(round(cx+sx*.48*sign),round(cy+sy*i/8)));
    }
    low.sort((a,b)=>a-b);
    const black=low[17]+1;
    let peak=0;
    for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++)peak=max(peak,grey(cx+x,cy+y)-black);
    for(let j=0;j<side;j++)for(let i=0;i<side;i++){
      const u=(i+.5)/side-.5,v=(j+.5)/side-.5;
      const x=cx+u*sx,y=cy+v*sy,ix=floor(x),iy=floor(y),fx=x-ix,fy=y-iy;
      const k=(grey(ix,iy)*(1-fx)+grey(ix+1,iy)*fx)*(1-fy)+(grey(ix,iy+1)*(1-fx)+grey(ix+1,iy+1)*fx)*fy;
      const a0=clamp((k-black)/max(peak,13));
      const edge=1-smooth(.28,.49,hypot(.92*u,v));
      d[(floor(a/5)*side+j)*w+a%5*side+i]=byte(255*a0*edge);
    }
  }
  return [d,w,h];
}
const common=`
uniform vec2 viewport,origin,mouse;
uniform float scale,wave,wind;
uniform vec3 touches[4];
uniform sampler2D bank,luminaire,rail,photo,haze,wood;
vec3 plate(vec2 q){
  return texture(photo,clamp((q-vec2(74.,112.))/vec2(1136.,2365.),vec2(.0005),vec2(.9995))).rgb;
}
vec4 lampPixel(vec2 p){
  vec2 q=vec2(962.,428.)+(p-vec2(1487.,158.)+mouse*vec2(7.,4.5))/.632;
  // Keep the top, the original column marking and the base. The change in
  // perspective is confined to the featureless length of unlit shaft.
  q.y+=345.*smoothstep(800.,1100.,q.y);
  vec2 uv=(q-vec2(518.,210.))/vec2(690.,1450.);
  if(uv.x<=0.||uv.x>=1.||uv.y<=0.||uv.y>=1.)return vec4(0.);
  return texture(luminaire,uv);
}
vec4 fenceTex(vec2 q){
  vec2 uv=(q-vec2(74.,1600.))/vec2(1136.,877.);
  if(uv.x<0.||uv.x>1.||uv.y<=0.)return vec4(0.);
  return textureLod(rail,uv,max(0.,log2(1.78/scale)));
}
vec3 pathSnow(vec2 q){
  // The entire footpath, including the corner, is mapped through a single
  // quadrilateral in the unbroken snow below the real fence.
  float dx=q.x-1614.;
  float foot=855.-.407*dx+1.19*max(0.,-dx);
  float t=clamp((q.y-foot)/max(1099.-foot,12.),0.,1.);
  vec2 head=vec2(1139.+.183*dx+min(dx,0.)*1.10,2061.-.221*dx-1.76*min(0.,dx));
  vec2 tail=vec2(937.+.771*dx,2456.-.213*dx);
  vec2 uv=mix(head,tail,t);
  vec3 ground=plate(uv);
  float fall=clamp(.55*pow(max(0.,dx)/385.,1.58)+.18*max(q.y-760.,0.)/420.,0.,.80);
  vec3 castShade=mix(vec3(.52,.575,.73),vec3(1.),smoothstep(-3.,30.,q.y-foot));
  vec3 old=plate(vec2(1075.+.34*dx,2230.+(q.y-900.)*.91-dx*.21));
  vec3 finish=ground*.78+.22*old;
  return finish*castShade*mix(vec3(1.01,1.001,.994),vec3(.65,.69,.811),fall);
}
vec4 railPixel(vec2 p){
  if(p.y<589.)return vec4(0.);
  vec2 q=p+mouse*vec2(10.,6.);
  float dx=q.x-1614.;
  float mag=.475-.000508*dx;
  vec4 nearRail=vec4(0.);
  if(dx<22.)nearRail=fenceTex(vec2(1160.,1630.)+vec2(dx,q.y-700.)/mag);
  if(dx<16.){
    float lo=855.-1.595*dx;
    float amt=smoothstep(27.,62.,q.y-lo)*smoothstep(-156.,-38.,dx);
    nearRail=mix(nearRail,vec4(pathSnow(q),1.),amt);
  }
  if(dx<0.)return nearRail;
  // The railing changes direction at the post. One continuous photographed
  // run is seen at a shallower angle, without mirroring or cycling balusters.
  float rise=700.-.178*dx;
  float foot=855.-.407*dx;
  float f=(q.y-rise)/(foot-rise);
  if(f<-.15)return nearRail;
  vec4 r;
  if(f>1.14)r=vec4(pathSnow(q),1.);
  else {
    // Advance to the next iron bay at the centre of a dark post.  The
    // joints use short, overlapping mattes to preserve the shadows below.
    float advance=dx*(2.83+.00150*dx);
    float u=834.+mod(advance,239.);
    float shade=1.-smoothstep(.90,1.,f);
    float u2=u;
    if(u>1051.)u2=u-239.;
    if(u<856.)u2=u+239.;
    float top=2109.-.401*u;
    float low=2415.-1.37*(u-818.);
    r=fenceTex(vec2(u,mix(top,low,f)));
    float weight=.5*(1.-smoothstep(0.,22.,min(u-834.,1073.-u)));
    vec4 adjacent=fenceTex(vec2(u2,mix(2109.-.401*u2,2415.-1.37*(u2-818.),f)));
    r=mix(r,adjacent,weight);
    float crestU=214.+2.61*dx;
    float cap=2109.-.401*crestU;
    vec4 capSnow=fenceTex(vec2(crestU,cap+f*(100.+.175*(1150.-crestU))*3.76));
    r=mix(capSnow,r,smoothstep(.195,.34,f));
    float nearestDepth=1.-smoothstep(.88,1.09,f);
    r.rgb=mix(r.rgb,vec3(.215,.201,.226)*r.a,.36*(1.-nearestDepth));
    r.rgb*=mix(vec3(1.),vec3(.68,.724,.821),smoothstep(0.,480.,dx));
    r=mix(r,vec4(pathSnow(q),1.),smoothstep(.945,1.107,f));
  }
  if(dx<22.)r=mix(nearRail,r,smoothstep(1.,20.,dx));
  return r;
}
`;


const sceneryVS=`#version 300 es
void main(){
  vec2 x=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(x,0.,1.);
}`;
const sceneryFS=`#version 300 es
precision highp float;
`+common+`
out vec4 color;
vec3 farDistrict(vec2 u){
  return texture(bank,(u-vec2(76.,916.))/vec2(1058.,768.)).rgb;
}
vec3 banks(vec2 p){
  vec2 c=vec2(76.,1253.)+(p-vec2(461.,492.))/1.055;
  vec3 sky=texture(haze,vec2((p.x+31.)/1982.,(p.y+17.)/524.)).rgb;
  if(p.y<420.)return sky;
  float y=p.y,x=p.x;
  // Along the bend, the high ridge of windows separates three depths:
  // a wooded near bank, the central city and the far side of the bay.
  vec3 under=sky;
  if(x<571.){
    float base=496.+14.*sin(.0063*x-.1)+.039*(x-290.);
    vec2 old=vec2(352.+x*.638,1247.+(y-base)*.665);
    vec3 a=farDistrict(old);
    a=mix(a,vec3(.92,1.,1.21)*dot(a,vec3(.33,.48,.19)),smoothstep(.12,.28,a.b-a.r)*.84);
    a*=vec3(.66,.74,.866);
    float hill=smoothstep(base-36.,base+15.,y);
    under=mix(sky,a,hill);
    float horizon=603.-27.*sin(.007*x+.87);
    float foot=smoothstep(horizon-28.,horizon+16.,y);
    vec2 quay=vec2(675.+x*.747,1357.+(y-horizon)*.72);
    vec3 oldBank=farDistrict(quay)*vec3(.43,.48,.54);
    under=mix(under,oldBank,foot);
  } else if(x>1433.){
    float qx=x-1450.;
    float high=476.-.033*qx+9.*sin(.016*qx-.36);
    vec3 ridge=farDistrict(vec2(83.+qx*.658,1247.+.544*(y-high)));
    ridge=mix(ridge,vec3(.98,.977,1.07)*dot(ridge,vec3(.31,.54,.15)),smoothstep(.115,.32,ridge.b-ridge.r)*.86);
    ridge*=vec3(.73,.80,.924);
    under=mix(sky,ridge,smoothstep(high-24.,high+9.,y));
    float road=731.-.056*qx;
    vec2 v=vec2(699.+qx*.90,1472.+(y-road)*.945);
    vec3 house=farDistrict(v)*vec3(.83,.86,.93);
    under=mix(under,house,smoothstep(road-177.,road-144.,y));
  }
  float edge=smoothstep(461.,520.,x)*(1.-smoothstep(1510.,1575.,x));
  vec3 centre=farDistrict(c);
  vec3 land=mix(under,centre,edge*smoothstep(441.,488.,y));
  // The lower channel and banks keep the undisturbed texture of real ice.
  if(y>645.){
    float u=89.+x*.590;
    vec3 west=plate(vec2(u,1521.+(y-748.)*.812));
    vec3 east=plate(vec2(118.+(x-1098.)*.741,1576.+(y-735.)*.781));
    vec3 nearIce=mix(west,east,smoothstep(1098.,1432.,x));
    float shelf=838.-.038*(x-1320.);
    float fade=smoothstep(shelf-48.,shelf+52.,y);
    float river=smoothstep(130.,474.,x)*(1.-smoothstep(1500.,1598.,x));
    if(x<461.)land=mix(land,nearIce,smoothstep(712.,779.,y));
    if(x>1510.)land=mix(land,nearIce,smoothstep(743.,795.,y));
    land=mix(land,nearIce,fade);
    if(c.y>1484.&&c.y<1640.&&c.x>380.&&river>0.){
      float left=503.-(c.y-1499.)*.95;
      float right=971.-max(c.y-1547.,0.)*2.1;
      float cover=smoothstep(1493.,1516.,c.y-.024*(c.x-700.))*
         (1.-smoothstep(1580.,1625.,c.y+.066*(c.x-684.)))*
         smoothstep(left,left+50.,c.x)*(1.-smoothstep(right-32.,right+27.,c.x));
      float j=c.y-1490.,u=c.x;
      float b=sin(.28*j+.032*u+wave*3.)+.46*sin(.89*j-.027*u-wave*6.);
      float h=sin(.73*j+.034*u+wave*5.+.42*b)+.51*sin(1.74*j-.037*u+wave*9.);
      float v=sin(1.32*j-.013*u-wave*7.+.45*b)+.50*cos(.47*j+.065*u+wave*4.);
      vec2 off=vec2(.53*b+.39*h,.41*v+.22*h)*(.74+.28*wind);
      for(int m=0;m<4;m++){
        vec3 q=touches[m];if(q.z<0.)break;
        vec2 z=(p-q.xy)*vec2(.58,2.36);
        float r=length(z);
        float f=sin(.24*r-q.z*27.)*exp(-.00049*pow(abs(r-q.z*97.),2.))*q.z*exp(-q.z*1.98);
        off+=f*vec2(2.,10.);
      }
      vec3 ref=farDistrict(c+off*cover);
      land=mix(land,ref,cover*river*(1.-fade));
      land*=1.+.023*cover*(.6*v+.4*b)*smoothstep(.18,.55,land.r);
    }
  }
  if(x<994.&&y>532.&&y<947.){
    vec2 t=vec2(539.,1480.)+(p-vec2(919.,728.))/2.02;
    vec2 st=(t-vec2(74.,1374.))/vec2(492.,221.);
    if(st.y>0.&&st.y<1.&&st.x<=1.){
      vec4 forest=texture(wood,st);
      land=land*(1.-forest.a)+forest.rgb*vec3(.908,.97,1.02);
    }
  }
  return land;
}
void main(){
  vec2 p=(vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y)-origin)/scale;
  vec3 base=banks(p+mouse*vec2(1.5,.9));
  float edge=length((p-vec2(1060.,522.))/vec2(1510.,1160.));
  base*=1.-.165*edge*edge;
  base*=vec3(.965,1.004,1.029);
  vec4 lum=lampPixel(p);
  float amber=smoothstep(.50,.99,lum.r)*(1.-smoothstep(.50,.97,lum.b));
  lum.rgb*=mix(vec3(1.),vec3(1.02,.969,1.005),amber);
  base=base*(1.-lum.a)+lum.rgb;
  vec4 post=railPixel(p);
  float right=smoothstep(1615.,1920.,p.x);
  float torch=exp(-pow(abs((p.x-1550.)/686.),2.));
  vec3 tint=mix(vec3(.61,.65,.805),vec3(.996,.971,.94),.35+.65*torch);
  base=base*(1.-post.a)+post.rgb*tint;
  float dith=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  color=vec4(base+dith*(.76/255.),1.);
}
`;

const flakesVS=`#version 300 es
precision highp float;
`+common+`
layout(location=0) in vec4 track;
layout(location=1) in vec4 size;
layout(location=2) in vec4 optics;
layout(location=3) in vec4 gust;
out vec2 at;
out vec4 col;
const float PI2=6.283185307179586;
void main(){
  float z=track.y;
  float phi=track.z;
  bool cone=optics.w>.5;
  float cycle=fract(track.x+wave*track.w/PI2);
  float span=1255.+size.w*272.;
  float y=span*cycle-84.-size.w*144.;
  float shear=.71+.48*optics.z;
  // Each depth has a different phase delay. A broad crosswind is followed
  // by smaller station-side curls. All harmonics have an integer period.
  float groundX=optics.x;
  float wind0=wave*2.+groundX*.0013-z*.91;
  float t1=wave*3.+phi+z*1.23;
  float t2=wave*(4.+floor(4.*gust.z))+.57*phi;
  float drift=(.28+z*.91)*wind*(89.*sin(wave+1.33-z)+
   51.*sin(wind0-.30)+23.*sin(3.*wave+.006*y+groundX*.0016-.75*z));
  float curl=(9.+12.*z)*sin(t1+.0026*y)+(6.+5.*z)*sin(t2+.0041*y);
  float x=groundX-(cycle-.5)*span*shear*(.36+.52*wind)+drift+curl;
  float bound=cone?1655.:2330.;
  x=mod(x-(cone?515.:-205.),bound)+(cone?515.:-205.);
  y+=sin(t1*2.+.007*x)*(3.2+9.*z)+cos(t2+.0017*x)*(4.3+3.*z);
  vec2 p=vec2(x,y)-mouse*vec2(1.,.62)*(4.+38.*z*z);
  for(int k=0;k<4;k++){
    vec3 d=touches[k];if(d.z<0.)break;
    vec2 q=p-d.xy;
    float f=d.z*exp(-2.55*d.z)*exp(-dot(q,q)/(27000.+d.z*8800.))*(1.+3.*z);
    p+=f*vec2(.65*q.x-.88*q.y,.8*q.y+.58*q.x-66.);
  }
  vec2 l=p-vec2(1487.,158.)+mouse*vec2(7.,4.5);
  float h=max(l.y,0.);
  float rx=(l.x+.33*l.y+7.)/(108.+.26*h);
  float ry=(l.y-88.)/(l.y<85.?155.:268.);
  float outside=exp(-rx*rx-ry*ry);
  float core=exp(-pow(abs((l.x+.38*l.y+9.)/(75.+.19*h)),2.)
             -pow(abs((l.y-24.)/117.),2.));
  float field=outside*.71+core*.78;
  if(cone)field*=smoothstep(538.,817.,p.x);
  float energy=(.76+.24*pow(abs(sin(t2+gust.w)),2.));
  float a=optics.y*energy;
  if(cone)a*=min(1.32,field*1.65);
  else a*=(.42+.65*min(1.,field));
  if(!cone&&z>.91)a*=.76;
  if(p.y>451.)a*=1.-.20*smoothstep(460.,875.,p.y);
  // A particle behind the post or the snow bank never shines through it.
  if(a>.012&&z<.72){
    if(p.x>1110.)a*=1.-smoothstep(.5,.98,lampPixel(p).a)*(1.-smoothstep(.41,.54,z));
    if(p.y>586.)a*=1.-smoothstep(.25,.88,railPixel(p).a);
  }
  if(a<.012||p.x< -110.||p.x>2030.||p.y< -100.||p.y>1180.){
    at=vec2(0.);col=vec4(0.);gl_Position=vec4(3.,3.,0.,1.);return;
  }
  float w=size.x*(cone?.77:.90)*(.92+.11*sin(2.*t1+gust.x));
  float rot=size.y+.125*sin(t2)+.11*cos(t1-.007*y)+.12*(wind-1.);
  float ratio=size.z*(.97+.055*cos(t1*2.));
  float c=cos(rot),s=sin(rot);
  vec2 q=vec2((gl_VertexID&1)==0?0.:1.,gl_VertexID<2?0.:1.);
  vec2 pt=p+mat2(c,s,-s,c)*((q-.5)*vec2(w,w*ratio));
  vec2 screen=(pt*scale+origin)/viewport;
  gl_Position=vec4(screen.x*2.-1.,1.-screen.y*2.,0.,1.);
  float kind=gust.y;
  at=(vec2(mod(kind,5.),floor(kind/5.))+q)/vec2(5.,4.);
  vec3 tone=mix(vec3(.755,.84,1.),vec3(.975,.985,1.),clamp(.42*gust.x+.41*outside,0.,1.));
  tone=mix(tone,vec3(1.,.947,.819),min(1.,core*1.29)*(.63+.35*gust.x));
  col=vec4(tone,min(.97,a));
}`;
const flakesFS=`#version 300 es
precision highp float;
in vec2 at;
in vec4 col;
uniform sampler2D atlas;
out vec4 color;
void main(){
  float v=texture(atlas,at).r;
  color=vec4(col.rgb,v*col.a);
}`;
function makeTracks(){
  const r=rng(498735),data=[];
  const mix=(x,y)=>x+(y-x)*r();
  const box=(lo,hi,n,small,big,alpha0,alpha1,filament)=>{
    for(let i=0;i<n;i++){
      const z=mix(lo,hi),seed=r(),near=z>.920;
      const kind=near?16+floor(r()*4):z>.729?12+floor(r()*4):floor(r()*12);
      let laps=Math.max(1,round((.60+3.20*z+1.38*z*z)*mix(.74,1.36)));
      // Randomised flight lengths break up equal-speed sheets of snow.
      if(filament)laps=max(1,round(mix(1.1,3.2)));
      const tone=mix(alpha0,alpha1)*(.60+.40*seed);
      const w=small+(big-small)*r()**1.48;
      const x=filament?mix(515,2170):mix(-205,2125);
      data.push(r(),z,r()*6.28318530718,laps,
        w,mix(-.44,.32),near?mix(.55,.86):mix(.47,.90),r(),
        x,tone,r(),filament?1:0,
        r(),kind,r(),mix(0,3));
    }
  };
  box(.02,.26,585,3.2,7.8,.18,.45,false);
  box(.22,.55,370,6.8,14.8,.22,.66,false);
  box(.15,.50,4940,6.5,16.3,.35,1.22,true);
  box(.40,.74,1720,11.4,23.8,.48,1.24,true);
  box(.53,.77,192,10.,25.,.26,.68,false);
  box(.75,.91,81,17.,39.,.22,.54,false);
  box(.93,1.,29,39.,106.,.105,.35,false);
  return new Float32Array(data);
}
scenes.winter=canvas=>{
  const source=window.TideAssets?.winter;
  if(!source)throw Error('Winter requires the original photograph.');
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:true});
  if(!gl)throw Error('Winter needs a WebGL 2 surface.');
  let disposed=false;
  const progs=[],textures=[],buffers=[],arrays=[];
  function compile(type,text){
    const shader=gl.createShader(type);gl.shaderSource(shader,text);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  function pipeline(v,f){
    const vs=compile(gl.VERTEX_SHADER,v),fs=compile(gl.FRAGMENT_SHADER,f),p=gl.createProgram();
    gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
    gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    const u={};gl.useProgram(p);
    for(const k of ['viewport','origin','mouse','scale','wave','wind','touches[0]'])u[k]=gl.getUniformLocation(p,k);
    for(const [i,k] of ['bank','luminaire','rail','atlas','photo','haze','wood'].entries())gl.uniform1i(gl.getUniformLocation(p,k),i);
    const a=gl.createVertexArray();gl.bindVertexArray(a);arrays.push(a);progs.push(p);return {p,u,a};
  }
  const main=pipeline(sceneryVS,sceneryFS),snow=pipeline(flakesVS,flakesFS);
  const field=makeTracks(),count=field.length/16,buf=gl.createBuffer();buffers.push(buf);
  gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,field,gl.STATIC_DRAW);
  for(let i=0;i<4;i++){
    gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,64,i*16);
    gl.vertexAttribDivisor(i,1);
  }
  function upload(number,plate,mono=false){
    const [raw,w,h]=plate;
    const tex=gl.createTexture();textures.push(tex);gl.activeTexture(gl.TEXTURE0+number);
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,mono?gl.R8:gl.RGBA8,w,h,0,mono?gl.RED:gl.RGBA,gl.UNSIGNED_BYTE,raw);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mono||number===1||number===2?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    if(mono||number===1||number===2)gl.generateMipmap(gl.TEXTURE_2D);
  }
  function prepare(){
    const p=extract(source);
    upload(0,skyline(p));upload(1,fixture(p));upload(2,handrail(p));upload(3,snowProfiles(p),true);
    upload(4,[new Uint8Array(p.buffer),1136,2365]);upload(5,valleySky(p));upload(6,peninsula(p));
  }
  prepare();
  const tapsBuf=new Float32Array(12);
  function render({t=0,dt=1/60,x=0,y=0,wind=1,depth=1,taps=[]}={}){
    if(disposed)return;
    const w=canvas.width,h=canvas.height;if(w<2||h<2)return;
    const scale=max(w/1920,h/1080),ox=(w-scale*1920)*.811,oy=(h-scale*1080)*.29;
    const mx=clamp(x,-1,1)*clamp(depth,0,1.6),my=clamp(y,-1,1)*clamp(depth,0,1.6);
    const wave=((t%20)+20)%20*Math.PI*.1;
    const force=clamp(wind,.2,1.8);
    tapsBuf.fill(-1);let z=0;
    for(let i=(taps?.length||0)-1;i>=0&&z<12;i--){
      const a=taps[i];if(!a||a.age<0||a.age>=3.6)continue;
      tapsBuf[z++]=(a.x*w-ox)/scale;tapsBuf[z++]=(a.y*h-oy)/scale;tapsBuf[z++]=a.age;
    }
    gl.viewport(0,0,w,h);gl.disable(gl.DEPTH_TEST);gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
    gl.colorMask(true,true,true,true);
    for(let i=0;i<textures.length;i++){
      gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,textures[i]);
    }
    function bind({p,u,a}){
      gl.useProgram(p);gl.bindVertexArray(a);
      gl.uniform2f(u.viewport,w,h);gl.uniform2f(u.origin,ox,oy);gl.uniform2f(u.mouse,mx,my);
      gl.uniform1f(u.scale,scale);gl.uniform1f(u.wave,wave);gl.uniform1f(u.wind,force);
      gl.uniform3fv(u['touches[0]'],tapsBuf);
    }
    bind(main);gl.drawArrays(gl.TRIANGLES,0,3);
    bind(snow);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,count);
    gl.disable(gl.BLEND);gl.bindVertexArray(null);
  }
  function dispose(){
    if(disposed)return;disposed=true;
    for(const x of textures)gl.deleteTexture(x);
    for(const x of buffers)gl.deleteBuffer(x);
    for(const x of arrays)gl.deleteVertexArray(x);
    for(const x of progs)gl.deleteProgram(x);
  }
  return {render,dispose};
};
})();



;
/* Wide inlet. The near survey follows the double turn in the source beach.
   The two source cuts exclude the player, the caption, and the progress track. */
(()=>{
'use strict';
const scenes=window.TideScenes=window.TideScenes||{};
const math=`
precision highp float;
precision highp sampler2D;
uniform sampler2D coast, breakers, field;
uniform vec2 screen, gaze;
uniform float phase, wind;
uniform vec3 rings[5];
const float TAU=6.283185307179586, H=.329, AR=1.777777778;
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float bell(float v){return exp2(-1.442695*v*v);}
float luma(vec3 c){return dot(c,vec3(.24,.61,.15));}
float grain(vec2 p){
 vec3 v=fract(p.xyx*vec3(.1031,.103,.0973)); v+=dot(v,v.yzx+33.33);
 return fract((v.x+v.y)*v.z)-.5;
}
vec4 swell(vec2 p){return textureLod(field,p,0.)-.5;}
vec3 original(vec2 q,float level){
 return textureLod(coast,(q-vec2(50.,230.))/vec2(1184.,741.),level).rgb;
}
vec3 material(vec2 q,float level){
 return textureLod(breakers,(q-vec2(50.,1320.))/vec2(1184.,1141.),level).rgb;
}
vec2 plane(vec2 q){
 float rz=q.y-H+.284;
 return vec2((q.x-.5)*AR,-.923)/rz;
}
vec2 frame(vec2 p){
 float a=screen.x/screen.y/AR;
 return vec2((p.x-.5)*min(1.,a)+.5,p.y);
}
vec2 interaction(vec2 at){
 vec2 total=vec2(0.);
 for(int i=0;i<5;i++){
  float age=rings[i].z;
  if(age<0.||age>4.)continue;
  vec2 d=(at-frame(rings[i].xy))*vec2(AR,1.);
  d.y*=1.65+.76*sat(.92-at.y);
  float l=length(d);
  float delta=l-(.015+.196*age-.014*age*age);
  float life=(1.-exp(-17.*age))*exp(-1.15*age);
  float ripple=bell(delta/(.019+.008*age))*sin(166.*delta);
  float wake=bell((delta+.02)/(.035+.017*age))*(.58+.42*cos(203.*delta));
  total+=vec2(ripple,wake)*life;
 }
 return total;
}
// The wetting front has unequal run-up and backwash. Adjacent shoals lag one another.
vec4 runup(vec2 p,vec3 profile){
 float x=p.x,y=p.y;
 float a=phase*3.-1.36+2.75*x-.83*y+.56*sin(phase+4.9*x-.41)+.72*sin(y*6.7+.34);
 float s=sin(a),c=cos(a);
 float b=phase*2.+x*5.42+.46*sin(2.6*x+phase)+1.26*y;
 float drift=.72+.21*sin(phase+1.85*x);
 float edge=profile.x+wind*drift*(.044*s+.008*sin(2.*a+.59)+.018*sin(b)+.008*cos(4.*phase+8.25*x));
 edge+=.006*sin(13.1*x-2.*phase+.6*sin(a)+9.5*y)+.004*sin(30.2*x+phase+2.1*cos(5.4*x-2.*phase)+7.6*y);
 float turn=bell((y-.887)/.052)*bell((x-.640)/.097);
 return vec4(mix(edge,profile.x,.54*turn),profile.x,c,s);
}
// Shoaling waves travel shorewards. Their front curves, splits, and loses height in the shallows.
vec4 wave(vec2 q,vec2 P,vec4 tide){
 float d=q.y-H;
 vec2 a=vec2(cos(phase),sin(phase)),b=vec2(cos(2.*phase-.53),sin(2.*phase-.53));
 vec4 slow=swell(P*vec2(.14,.22)+.034*a+vec2(.13,.63));
 vec4 chop=swell(P*vec2(.39,.61)+.033*b+.036*slow.rg+vec2(.57,.25));
 float outer=P.y+.186*P.x+.042*sin(2.25*P.x+phase)+.036*cos(4.1*P.x+.9*P.y-2.*phase);
 float rel=q.y-tide.x;
 float place=1.43*outer+.20*slow.r+.052*chop.r+.083*sin(3.1*P.x+phase);
 float z1=place*TAU-3.*phase+1.07;
 float z2=TAU*(1.97*P.y+.22*P.x+.25*slow.r+.052*chop.r)-4.*phase+.94*sin(.98*P.x+phase);
 float z3=TAU*(1.08*P.y+.41*P.x+.146*slow.r)-2.*phase+.91;
 float train=sin(z1)+.30*sin(z1*2.-.64);
 float w= (.66*train+.33*sin(z2)+.31*sin(z3)+.56*slow.r+.22*chop.g);
 float slope=.64*cos(z1)+.39*cos(2.*z1-.64)+.39*cos(z2)+.21*cos(z3)+.44*chop.r;
 float tumbling=bell((cos(z1+.34)-1.)/.405)*(.63+.37*sin(P.x*3.1+phase));
 float fracture=bell((cos(z2-.1)-1.)/.52)*(.53+.47*cos(P.x*4.75-2.*phase));
 return vec4(w,slope,tumbling,fracture);
}
// Keep the inlet and the small light in the centre. Extend only the lateral cloud and tree banks.
vec2 landscape(vec2 p){
 float u=(p.x-.157)/.647;
 if(p.x>.55){float v=(p.x-.55)/.45;u=.607418856+.392581144*v*(1.772-1.015*v+.243*v*v);}
 float l=max(0.,-u);
 float x=58.+1165.*(u+2.*l);
 float y=875.6+1922.*(p.y-H)-5.4*sq(sat(1.-p.y/.175));
 float natural=(1.-smoothstep(690.,868.,y))*smoothstep(337.,657.,y);
 if(l>0.){
  x+=l*470.+67.*sin(10.3*l)*smoothstep(.0,.18,l);
  y+=natural*(31.*sin(6.35*l)+15.*sin(13.*l));
  y-=natural*31.*smoothstep(.02,.19,l)*smoothstep(647.,727.,y);
 }
 float headland=smoothstep(.68,1.04,p.x)*smoothstep(510.,633.,y);
 y+=natural*headland*(69.+13.*sin(31.*p.x-.6)+5.6*sin(87.*p.x));
 return vec2(x,y);
}
vec3 distant(vec2 p){
 vec2 base=landscape(p);
 float x=base.x,y=base.y;
 float cloud=1.-smoothstep(601.,652.,y);
 float drift=cloud*wind;
 x+=drift*(5.35*sin(phase+.29)+1.08*sin(phase*2.+p.y*5.1)+.62*gaze.x);
 y+=drift*(1.13*cos(phase+1.9*p.x)+.46*gaze.y);
 vec2 uv=vec2(x,clamp(y,239.,964.));
 vec3 c=original(uv,0.);
 vec3 soft=original(uv,1.45);
 float flank=smoothstep(.022,.185,.157-p.x);
 float flankCloud=(1.-smoothstep(492.,643.,y))*flank;
 if(flankCloud>0.){
  vec2 source=vec2(330.+534.*p.x+17.*sin(phase+2.*p.x),clamp(253.+(y-238.)*.92+46.*sin(p.x*11.3),240.,656.));
  c=mix(c,original(source,.24),.73*flankCloud);
  soft=mix(soft,original(source,1.45),.73*flankCloud);
 }
 c*=1.-.45*sq(sat(1.-p.y/.115));
 float mask=1.-smoothstep(.075,.155,luma(c));
 c=mix(c,soft,.28*mask)+.22*(c-soft)*(1.-mask);
 c+=clamp(c-soft,vec3(-.023),vec3(.026))*.36*smoothstep(629.,672.,y);
 float tint=smoothstep(.035,.22,luma(c));
 c*=mix(vec3(.966,1.016,1.18),vec3(1.09,1.085,1.084),tint);
 c+=vec3(.0025,.0055,.0100)*mask;
 c+=cloud*c*.018*sin(phase*2.+p.x*4.85);
 return c;
}
vec3 finish(vec3 col,vec2 uv){
 float sensor=grain(uv*screen);
 vec2 c=(uv-.5)*vec2(1.04,.82);
 col*=1.-.126*dot(c,c);
 col+=sensor*(.0058+.007*smoothstep(.06,.52,col.g));
 vec3 h=max(col-vec3(.78,.845,.886),vec3(0.));
 return clamp(col-h+vec3(.22,.155,.114)*(1.-exp(-h/vec3(.22,.155,.114))),0.,1.);
}
`;
const skyVS=`#version 300 es
precision highp float;
out vec2 st;
void main(){
 vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 st=vec2(v.x,1.-v.y);gl_Position=vec4(v*2.-1.,0.,1.);
}`;
const skyFS='#version 300 es\n'+math+`
in vec2 st;
out vec4 color;
void main(){
 vec2 p=frame(st);
 color=vec4(finish(distant(p),st),1.);
}
`;
const waterVS='#version 300 es\n'+math+`
layout(location=0) in vec2 st;
layout(location=1) in vec3 profile;
out vec2 coastCoord;
out vec2 uv;
out vec2 world;
out vec4 state;
out vec4 waves;
out vec2 hit;
void main(){
 float a=screen.x/screen.y/AR;
 vec2 p=frame(st);
 uv=p;
 state=runup(p,profile);
 coastCoord=profile.yz;
 vec2 P=plane(p);
 hit=interaction(p);
 waves=wave(p,P,state);
 float d=p.y-H;
 float openSea=smoothstep(.023,.338,d);
 float shore=smoothstep(-.004,.127,state.x);
 float z=(.0018+.0072*openSea)*wind*waves.x+.0056*hit.x;
 z*=shore*smoothstep(.017,.069,d);
 float dx=((.0029*waves.y+.0015*waves.x)*openSea*wind+.0011*hit.x)*shore;
 world=P;
 vec2 pos=st+vec2(dx/min(1.,a),-z);
 gl_Position=vec4(pos.x*2.-1.,1.-pos.y*2.,0.,1.);
}
`;
const waterFS='#version 300 es\n'+math+`
in vec2 uv;
in vec2 world;
in vec2 coastCoord;
in vec4 state;
in vec4 waves;
in vec2 hit;
out vec4 color;
vec4 sampleField(vec2 p){return texture(field,p)-.5;}
void main(){
 vec2 st=vec2(gl_FragCoord.x/screen.x,1.-gl_FragCoord.y/screen.y);
 vec2 p=uv;
 float d=p.y-H;
 vec2 P=world;
 float x=p.x;
 float sea=smoothstep(.03,.25,d);
 float near=smoothstep(.08,.48,d);
 float f=phase;
 vec2 a=vec2(sin(f),cos(f)),b=vec2(cos(2.*f-1.),sin(2.*f-1.)),c=vec2(sin(3.*f+.3),cos(3.*f+.3));
 float flow=state.w;
 float ebb=.5-.5*state.z;
 vec2 transport=wind*(a*.027+b*.011+vec2(.018,.072)*flow);
 vec4 mass=sampleField(P*vec2(.149,.188)+transport*.29+vec2(.32,.38));
 vec4 bent=sampleField(P*vec2(.318,.49)+.037*mass.rg+transport*.58+vec2(.26,.17));
 vec4 swirl=sampleField(P*vec2(.622,1.02)+.026*bent.rg+.037*mass.rg+transport*1.08+vec2(.31,.64));
 vec4 fine=sampleField(P*vec2(1.27,2.24)+.018*swirl.rg+.028*bent.rg+transport*1.72+.013*c);
 vec4 bed=sampleField(P*vec2(.24,.57)+vec2(.12,.53));
 vec4 sand=sampleField(P*vec2(1.18,1.91)+.014*bed.rg);
 float shoreBreak=.024*mass.r+.022*bent.r+.014*swirl.r+.006*swirl.g+.0028*fine.g;
 float rough=.033*bed.r+.009*bed.g+.003*sand.r+.002*sand.g+.0013*sand.b;
 float level=state.x+.53*rough+.64*shoreBreak+.011*hit.x;
 float beach=state.y+.60*rough;
 float wash=smoothstep(-.0022,.0071,level);
 float wet=smoothstep(-.13,-.025,beach+.035*bed.r);
 float shoreline=bell(level/.086);
 float flood=bell((level-.068)/.136);
 float wake=bell((level-.035)/.064);
 float lip=bell((level-.006-.0012*fine.r)/.0084);
 float tilt=.12*waves.y+.075*bent.r+.084*swirl.g+.042*fine.g;
 float volume=sat(.55+.70*mass.r+.44*bent.r+.29*swirl.r+.15*swirl.g);
 float broken=sat(.52+.79*bent.g+.46*swirl.r+.52*swirl.g+.31*fine.r+.19*fine.g);
 float daylight=bell((x-.30+.058*mass.r)/.39);
 // Sample a clean strip of water just below the headland. Small normals disturb its reflection.
 vec2 rq=vec2(landscape(p).x,909.+47.*smoothstep(.021,.144,d));
 rq.y+=clamp((waves.x*2.4+9.*bent.r+4.*swirl.g+1.3*fine.g)*sea,-10.,9.);
 rq.x+=clamp((7.*mass.r+3.*bent.r+1.32*waves.y)*sea,-6.,6.);
 vec3 warm=original(rq,.25);
 vec3 moon=mix(vec3(.045,.071,.117),vec3(.111,.152,.190),.34+.66*daylight);
 vec3 water=mix(warm,moon,smoothstep(.033,.202,d));
 water*=1.+(.13*waves.y+.08*bent.r+.12*swirl.g+.06*fine.g)*sea;
 water+=vec3(.058,.042,.029)*daylight*sea*sat(.44+waves.x*.33+tilt)*exp(-d*4.4);
 // The luminous population is patchy. It flashes where orbital velocity steepens the front.
 float depthBand=smoothstep(.079,.242,d+.105*(x-.5)+.058*mass.r+.015*bent.r);
 float cross=.55+.22*sin(3.6*P.x+2.1*P.y+f)+.28*mass.r+.19*bent.r;
 float crest=waves.z*(.49+.67*volume)+waves.w*(.22+.61*broken);
 float impact=sat(.8*crest+.31*max(0.,waves.y)+.21*volume);
 float uprush=(.50+.40*state.z+.10*flow);
 float excite=depthBand*(.502+.16*cross+.286*volume+.154*impact)+(.113+.135*uprush)*flood;
 float plume=sea*sat((.35+cross)*(.50*crest+.10*volume)+.16*max(0.,tilt));
 excite+=plume*(.16+.15*depthBand)+.11*wake;
 float bio=sat(excite);
 // Photo pigments, capillary streaks and suspended flashes move at different velocities.
 // Cover the full photographed foreground, up to the last clean row above the progress bar.
 float srcY=1340.+1084.*sat((d-.122)/.551)+10.*mass.r+4.6*bent.r-14.*flow-5.8*waves.x;
 srcY=clamp(srcY,1324.,2453.);
 float width=1090.-357.*smoothstep(1515.,1755.,srcY)-111.*smoothstep(1926.,2186.,srcY);
 float sx=.037+.911*x+.021*sin(f+.3*p.y)+.009*a.y+.008*mass.r+.003*bent.r;
 vec2 raw=vec2(62.+width*clamp(sx,.002,.998),srcY);
 vec3 originalBlue=material(raw,.0);
 vec3 diffused=material(raw,3.45);
 vec3 tint=material(raw,5.5);
 float resolve=smoothstep(.098,.17,d);
 vec3 micro=(originalBlue-diffused)*resolve;
 vec2 uv2=vec2(787.-655.*x,1384.+966.*sat((d-.075)/.62));
 uv2+=vec2(27.,28.)*b+vec2(12.,23.)*c+vec2(1.7,2.4)*swirl.rg+vec2(2.,3.)*waves.y;
 uv2=clamp(uv2,vec2(62.,1325.),vec2(910.,2442.));
 vec3 sparkle=(material(uv2,.04)-material(uv2,2.62))*resolve;
 float silver=max(0.,luma(micro));
 float foam=max(0.,luma(sparkle));
 float capillary=sat(.39+1.21*swirl.r+.63*swirl.g+.64*fine.r+.56*fine.g+.36*fine.b);
 vec3 dye=mix(tint,diffused,.82*resolve);
 dye*=vec3(.986,1.02,1.027);
 dye+=vec3(.048,.073,.072)*(volume-.42)+vec3(.058,.116,.133)*tilt;
 dye=mix(dye,vec3(.256,.533,.693)+.2*dye,.13*sea*(1.-smoothstep(.47,.68,d)));
 vec3 springLight=mix(vec3(.012,.078,.191),vec3(.013,.172,.293),cross);
 water+=springLight*plume*(1.-bio)*(.52+.48*sea);
 water=mix(water,dye,bio);
 water+=vec3(.018,.062,.077)*depthBand*impact;
 water+=(micro*(.91+.31*near)+sparkle*(.31+.29*broken))*bio;
  water+=vec3(.42,.65,.68)*(silver+.59*foam)*(.28+.51*volume)*bio;
 float castLight=smoothstep(.05,.345,d);
 float refNear=smoothstep(.23,.40,d);
 vec2 waterUV=vec2(75.+636.*(x*.998+.015*sin(phase*2.+4.*x)),1430.+976.*sat((d-.167)/.506));
 waterUV+=vec2(5.,6.)*waves.x+vec2(7.,4.)*bent.rg+vec2(12.,25.)*a;
 waterUV.x-=max(0.,waterUV.x-552.)*.17*smoothstep(1840.,2150.,waterUV.y);
 vec3 closeColor=material(waterUV,.12);
 vec3 pale=closeColor-material(waterUV,3.3);
 water+=pale*(.24+.33*refNear)*castLight*bio;
 water+=vec3(.51,.63,.52)*max(0.,luma(pale)-.035)*refNear;
 float lace=smoothstep(.27,.90,capillary)*(.39+.72*broken);
 float white=flood*(.011+.046*lace+.083*silver)+wake*(.022+.062*broken+.073*lace);
 white+=lip*(.030+.17*lace+.13*foam+.090*broken)*(.67+.62*uprush);
 white+=impact*depthBand*.062*lace;
 water+=vec3(.70,.89,.86)*white;
 water+=vec3(.017,.046,.049)*wake*(.55+.47*uprush);
 water+=vec3(.23,.51,.61)*hit.y*(.74+.30*broken)+vec3(.033,.084,.116)*hit.x;
 // Wet sand stays fixed. Reflected light and the thin layer of spent foam recede separately.
 vec2 ss=vec2(1094.+111.*sin(P.x*1.43+P.y*1.16),1913.+201.*sin(P.y*2.4-.31*P.x));
 vec3 soil=material(ss,2.1);
 vec3 dark=mix(vec3(.042,.049,.060),vec3(.056,.084,.114),wet);
 dark=mix(dark,soil,.23);
 dark+=vec3(.035,.035,.038)*(bed.r*.64+bed.g*.36+sand.g*.34+sand.b*.45);
 dark+=vec3(.018,.019,.018)*sand.a;
 float sheet=wet*(.36+.64*ebb)*sat(.53+.67*bed.r+.39*bed.g+.18*sand.r);
 dark+=vec3(.021,.088,.129)*sheet;
 float trail=bell((beach+.060+.021*bed.r)/.036)*sheet*(.68+.30*bed.g);
 dark+=vec3(.028,.100,.151)*trail;
 dark+=vec3(.011,.046,.101)*bell(level/.109);
 dark+=vec3(.020,.109,.256)*bell(level/.047)*(.70+.45*volume);
 dark+=vec3(.048,.138,.218)*bell((level+.002)/.015)*(.89+.37*bed.r+.22*broken);
 dark+=vec3(.103,.22,.33)*foam*sheet;
 dark+=vec3(.083,.182,.242)*hit.y*wet;
 // Flecks concentrate where capillary flow tears holes in the film.
 vec2 fleckUV=vec2(79.+642.*x+23.*sin(1.8*x+f),1488.+562.*d+21.*sin(3.01*x-2.*f)-12.*flow);
 vec3 flecks=material(fleckUV,.0)-material(fleckUV,2.7);
 float bits=max(0.,luma(flecks)-.024);
 float silverLine=bell((level-.004+.0026*fine.g)/.0026);
 float lacing=bell((level-.023-.016*bent.r-.009*swirl.g-.004*fine.r)/.0034);
 float lastReach=bell((beach+.041-.019*bed.r-.013*sand.r-.0032*sand.g)/.0027);
 float frayed=bell((level+.007+.011*swirl.r+.004*fine.g)/.0033);
 // Two staggered cuts of the actual capillary texture preserve small, directional details at 4K.
 vec2 grains=vec2(x*3.94+.34*P.x,d*3.31+.38*P.y)+vec2(.011,.032)*waves.x;
 grains+=vec2(.016,.047)*mass.rg+vec2(.008,.010)*bent.rg+vec2(.05,.069)*a+vec2(.011,.045)*b;
 grains.y+=.042*flow+.038*hit.x;
 vec2 ga=fract(grains),gb=fract(grains+vec2(.516,.432));
 vec2 ca=(ga-.5)*2.,cb=(gb-.5)*2.;
 float wa=(1.-sq(ca.x))*(1.-sq(ca.y)),wb=(1.-sq(cb.x))*(1.-sq(cb.y));
 wa=wa*wa;wb=wb*wb;
 float lod=clamp(log2(2640./screen.x),0.,2.4);
 vec2 pga=vec2(116.,1384.)+ga*vec2(583.,491.);
 vec2 pgb=vec2(188.,1440.)+gb*vec2(566.,520.);
 vec3 fineA=material(pga,lod)-material(pga,lod+1.68);
 vec3 fineB=material(pgb,lod)-material(pgb,lod+1.68);
 vec3 film=(wa*fineA+wb*fineB)/max(.041,wa+wb);
 float shimmer=max(0.,luma(film)-.015);
 water+=film*(.35*sea+.45*bio+.36*lip);
 water+=vec3(.34,.50,.58)*shimmer*bio*(.56+.67*broken);
 dark+=vec3(.47,.83,.93)*shimmer*(.09+.79*sheet+.73*frayed)*wet;
  // The narrow visible line comes from the photographed foam. The adjacent wet film retains its own normals.
 vec2 matchUV=vec2(coastCoord.x-39.-clamp(level,-.026,.074)*1770.,coastCoord.y+24.*flow+5.1*bent.r);
 vec3 curl=material(clamp(matchUV,vec2(58.,1327.),vec2(1226.,2454.)),.10);
 vec3 foamPlate=material(clamp(matchUV,vec2(58.,1327.),vec2(1226.,2454.)),3.1);
 vec3 trapped=curl-foamPlate;
 float crestArea=bell((level-.022)/.045)*smoothstep(.23,.32,d);
 water+=crestArea*(trapped*.59+vec3(.14,.19,.15)*max(0.,luma(curl)-.32));
 water=mix(water,water*vec3(.78,.88,.95)+foamPlate*vec3(.24,.15,.10),.58*crestArea);
 dark+=vec3(.009,.051,.126)*bell((level+.024)/.049)*(.4+.6*broken);
 water*=1.-.068*smoothstep(.23,.45,d);
 vec3 col=mix(dark,water,wash);
 col+=vec3(.52,.74,.71)*silverLine*(.05+.17*lace+.19*capillary*broken);
 col+=vec3(.49,.68,.63)*lacing*(.17*lace+.074*capillary+.68*bits)*wash;
 col+=vec3(.077,.22,.29)*frayed*(.14+.67*lace+.66*bits)*(.37+.63*ebb);
 col+=vec3(.017,.100,.123)*lastReach*(1.-wash)*sheet*sat(.45+2.5*sand.g+1.1*sand.b);
 col+=vec3(.41,.78,.85)*bits*(.35*sea*bio+sheet*(1.-wash)*.43);
 if(d<.059)col=mix(distant(p),col,smoothstep(.020,.052,d));
 color=vec4(finish(col,st),1.);
}`;
function spectrum(){
 const N=512,n=N*N,out=new Uint8Array(n*4),buf=new Float32Array(n);
 let seed=0x62f47ca3;
 function rand(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;}
 for(let k=0;k<3;k++){
  buf.fill(0);let amp=1,energy=0;
  for(let dim=[8,32,128][k];dim<=N;dim*=2){
   const tile=Float32Array.from({length:dim*dim},()=>rand()-.5);
   const mask=dim-1,sc=dim/N;
   for(let y=0;y<N;y++){
    const b=y*sc,iy=b|0,fy=b-iy,t=fy*fy*(3-2*fy);
    const a=iy*dim,c=((iy+1)&mask)*dim;
    for(let x=0;x<N;x++){
     const p=x*sc,ix=p|0,fx=p-ix,s=fx*fx*(3-2*fx),nx=(ix+1)&mask;
     buf[y*N+x]+=amp*((tile[a+ix]*(1-s)+tile[a+nx]*s)*(1-t)+(tile[c+ix]*(1-s)+tile[c+nx]*s)*t);
    }
   }
   energy+=amp*amp;amp*=.603;
  }
  const gain=201/Math.sqrt(energy);
  for(let i=0;i<n;i++)out[4*i+k]=Math.min(255,Math.max(0,127.5+buf[i]*gain));
 }
 for(let i=0;i<n;i++)out[4*i+3]=rand()*256;
 return out;
}
// Measured strand positions in the source. The two end points continue just outside the frame.
function shoal(cols,rows){
 const p=[
  [1630,1580,1.25],[1410,1610,1.095],[1230,1642,.987],[1133,1657,.914],
  [1035,1685,.837],[967,1720,.792],[932,1767,.765],[917,1811,.751],
  [929,1857,.760],[951,1907,.777],[953,1945,.774],[930,1983,.755],
  [879,2024,.719],[815,2072,.676],[770,2129,.647],[749,2183,.630],
  [752,2222,.630],[768,2264,.643],[817,2291,.679],[909,2302,.734],
  [1024,2311,.804],[1124,2325,.868],[1198,2352,.928],[1230,2393,.978],
  [1330,2470,1.043],[1510,2590,1.17]
 ];
 const poly=[];
 for(let i=0;i<p.length-1;i++){
  const a=p[Math.max(0,i-1)],b=p[i],c=p[i+1],d=p[Math.min(p.length-1,i+2)];
  for(let k=0;k<4;k++){
   const s=k/4;
   const xyz=b.map((v,j)=>.5*(2*v+(c[j]-a[j])*s+(2*a[j]-5*v+4*c[j]-d[j])*s*s+(-a[j]+3*v-3*c[j]+d[j])*s*s*s));
   poly.push([xyz[2]*16/9,(xyz[1]-107)/2350,xyz[0],xyz[1]]);
  }
 }
 const points=new Float32Array((cols+1)*(rows+1)*5);
 const indices=new Uint32Array(cols*rows*6);
 let i=0,j=0;
 for(let y=0;y<=rows;y++){
  const v=.296+.752*(y/rows);
  for(let x=0;x<=cols;x++){
   const u=x/cols*1.032-.016;
   points[i++]=u;points[i++]=v;
   let closest=1e8,sd=0,sx=0,sy=0;
   const ax=u*16/9;
   for(let k=1;k<poly.length;k++){
    const a=poly[k-1],b=poly[k],dx=b[0]-a[0],dy=b[1]-a[1];
    const vx=ax-a[0],vy=v-a[1];
    const t=Math.max(0,Math.min(1,(vx*dx+vy*dy)/(dx*dx+dy*dy)));
    const dd=(vx-t*dx)**2+(vy-t*dy)**2;
    if(dd<closest){
     closest=dd;
     sd=dx*vy-dy*vx>0?1:-1;
     sx=a[2]+t*(b[2]-a[2]);sy=a[3]+t*(b[3]-a[3]);
    }
   }
   points[i++]=sd*Math.sqrt(closest);points[i++]=sx;points[i++]=sy;
   if(x<cols&&y<rows){
    const grid=x+y*(cols+1),b=grid+cols+1;
    indices[j++]=grid;indices[j++]=b;indices[j++]=grid+1;
    indices[j++]=b;indices[j++]=b+1;indices[j++]=grid+1;
   }
  }
 }
 return{points,indices};
}
function cut(source,y,h){
 const c=document.createElement('canvas');c.width=1184;c.height=h;
 const ctx=c.getContext('2d',{alpha:false});
 ctx.drawImage(source,50,y,1184,h,0,0,1184,h);
 return c;
}
scenes.shore=function(canvas){
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,stencil:false,depth:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
 if(!gl)throw Error('夜光海岸需要 WebGL 2。');
 const src=window.TideAssets.shore;
 if(!src)throw Error('缺少海岸底片。');
 const touch=new Float32Array(15);
 let disposed=false,sky,water,geo,vbo,ebo,count,images;
 function program(v,f){
  const p=gl.createProgram();
  for(const [kind,s] of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){
   const sh=gl.createShader(kind);gl.shaderSource(sh,s);gl.compileShader(sh);
   if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
   gl.attachShader(p,sh);gl.deleteShader(sh);
  }
  gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);
  const u={};
  for(const k of ['screen','phase','wind','gaze','rings[0]','coast','breakers','field'])u[k]=gl.getUniformLocation(p,k);
  gl.uniform1i(u.coast,0);gl.uniform1i(u.breakers,1);gl.uniform1i(u.field,2);
  return{p,u};
 }
 function upload(i,pixels){
  const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  if(i===2)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,i===2?gl.REPEAT:gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,i===2?gl.REPEAT:gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);return t;
 }
 function build(){
  sky=program(skyVS,skyFS);water=program(waterVS,waterFS);
  images=[upload(0,cut(src,230,741)),upload(1,cut(src,1320,1141)),upload(2,spectrum())];
  const {points,indices}=shoal(448,204);count=indices.length;
  geo=gl.createVertexArray();gl.bindVertexArray(geo);
  vbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,20,0);
  gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,20,8);
  ebo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ebo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.bindVertexArray(null);
 }
 build();
 function lost(e){e.preventDefault();}
 function restored(){if(!disposed)build();}
 canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 return{
  render({t=0,dt=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
   if(disposed||!canvas.width||!canvas.height||gl.isContextLost())return;
   const w=canvas.width,h=canvas.height;
   const f=((t%20)+20)%20*Math.PI/10;
   const amp=Math.min(1.45,Math.max(.18,Math.sqrt(Math.max(0,wind))));
   for(let i=0;i<5;i++){const a=taps[taps.length-1-i];touch[i*3]=a?a.x:0;touch[i*3+1]=a?a.y:0;touch[i*3+2]=a?a.age:-1;}
   gl.viewport(0,0,w,h);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
   gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);
   for(let i=0;i<images.length;i++){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,images[i]);}
   function uniforms(layer){
    const {p,u}=layer;gl.useProgram(p);gl.uniform2f(u.screen,w,h);gl.uniform1f(u.phase,f);
    gl.uniform1f(u.wind,amp);gl.uniform2f(u.gaze,x*depth,y*depth);gl.uniform3fv(u['rings[0]'],touch);
   }
   gl.bindVertexArray(null);uniforms(sky);
   gl.enable(gl.SCISSOR_TEST);
   const span=Math.max(.12,1.77777778*h/w);
   const h0=Math.min(h,Math.ceil(h*(.50+.024/span)));
   gl.scissor(0,h-h0,w,h0);gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST);
   gl.bindVertexArray(geo);uniforms(water);gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
   gl.bindVertexArray(null);
  },
  dispose(){
   if(disposed)return;disposed=true;
   canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);
   gl.deleteBuffer(vbo);gl.deleteBuffer(ebo);gl.deleteVertexArray(geo);
   gl.deleteProgram(sky.p);gl.deleteProgram(water.p);
   for(const t of images)gl.deleteTexture(t);
  }
 };
};
})();











;
/* Blue morpho · extended field. The photograph is loaded only through its clean rectangles. */
;(()=>{
'use strict';
const SIZE=[1128,1772], ORIGIN=[78,122];
const V='#version 300 es\n'+`
precision highp float;
layout(location=0) in vec2 photo;
uniform vec4 frame;
uniform mat2 view;
uniform vec2 beat;
uniform vec4 pose;
uniform vec2 tilt;
uniform vec2 breath;
uniform highp int part;
uniform sampler2D rawMap;
out vec2 tc;
out vec3 normal;
out vec3 pos;
out vec3 fibre;
out vec2 response;
vec2 turn(vec2 p,float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c)*p;}

vec3 surface(vec2 px){
 vec2 rel=px-vec2(900.,1090.);
 vec2 q=rel;
 vec2 axis=normalize(vec2(-.805,.595));
 float z=0.;
 float a=atan(rel.y,-rel.x);
 float len=length(rel);

 if(part==6){
   vec2 axisP=(px-vec2(433.,398.))*.73;
   float sway=1.-smoothstep(-137.,-42.,axisP.y);
   axisP.x+=sway*(1.33*pose.w+breath.x*1.72);
   axisP.x+=smoothstep(32.,145.,axisP.y)*(1.04*beat.x+.48*breath.x);
   q=turn(axisP,-.365);
   z=9.+4.*cos(axisP.x*.092)+sway*2.*breath.y;
 }else if(part!=3){
   bool fore=part==0||part==2||part==5;
   bool farSide=part==2||part==4||part==5;
   if(part==0){
     float reach=max(0.,-rel.x*.001219);
     float pennant=pow(reach,2.08);
     float edge=smoothstep(865.,1320.,px.y);
     q+=vec2(-(537.-124.*edge),-221.-49.*edge)*pennant;
     q.y-=112.*sin(3.14*reach)*reach-abs(rel.y)*.03; q.y+=.19*(rel.y+15.)*reach;
   }else if(part==1){
     float reach=max(0.,rel.y*.00124);
     q.x-=122.*reach*reach+max(0.,-rel.x)*.248;
     q.y-=20.*reach*reach;
   }else if(part==2){
     float reach=max(0.,-rel.y*.001035);
     float axisX=max(0.,rel.x*.003268);
     q=mat2(1.71,.21,-.452,.865)*rel;
     q.x+=60.*axisX*axisX+131.*reach*reach;
     q.y+=103.*axisX-139.*reach*axisX+24.*(1.-axisX)*reach;
   }else if(part==5){
     float extent=clamp(-rel.x*.001206,.0,1.);
     float lamina=clamp((rel.y+244.)*.00192,.0,1.);
     q=mat2(-1.037,.796,-.674,-.909)*rel;
     q+=vec2(183.,29.)*extent*extent;
     q.y+=82.*sin(extent*3.14)*lamina; q.y+=16.*sin(lamina*5.0)*extent;
   }else{
     float stretch=smoothstep(.0,825.,rel.y);
     q=mat2(-.62,-.909,1.142,-.184)*rel;
     q+=vec2(66.*stretch,88.*stretch+26.*sin(rel.x*.007)*stretch); q.y+=.094*rel.y;
   }

   // The black proximal crop is brought back to the articulation of the
   // thorax while the outer membrane keeps its photographic proportions.
   float join=smoothstep(24.,318.,length(q));
   q*=.298+.702*join;
   q=view*q;
   axis*=farSide?-1.:1.;
   float across=max(0.,dot(q,axis));
   float along=dot(q,vec2(axis.y,-axis.x));
   float rad=length(q);
   float dist=clamp(rad*.00092,0.,1.3);
   float base=farSide?-.399:(fore?.328:.257);
   float bend=beat.x+beat.y*dist+pose.x*(along*.00125);
   float roll=pose.y+pose.z*dist;
   float camber=sin(min(3.15,rad*.00262))*(fore?24.:15.);
   float fan=(fore?13.9:10.8)*a;
   float fold=(1.-exp(-len*.0042))*(4.4*cos(fan+dist*1.9)+1.9*sin(fan*1.67-dist*.76));
   vec2 tex=(px-vec2(78.,122.))/vec2(1128.,1772.);
   vec3 local=textureLod(rawMap,tex,3.12).rgb;
   float scallop=(local.b*.94+local.g*.63-local.r*.58);
   float h=camber+fold+2.9*scallop;
   float l=across/cos(base);
   float dh=l*cos(base+bend)-across-h*sin(bend);
   z=l*sin(base+bend)+h*cos(bend);
   q+=axis*dh;
   q=turn(q,roll);
 }else{
   q=view*q;
   float thorax=exp(-dot(rel,rel)*.00031);
   z=12.*thorax+2.*breath.y*thorax;
   q+=rel*thorax*(.009*breath.y);
 }
 vec3 P=vec3(q,z);
 P.xz=turn(P.xz,tilt.x);P.yz=turn(P.yz,tilt.y);
 P.xy+=breath;
 return P;
}
void main(){
 tc=(photo-vec2(78.,122.))/vec2(1128.,1772.);
 vec3 p=surface(photo);
 vec3 tangent=surface(photo+vec2(1.5,0.))-p;
 vec3 vertical=surface(photo+vec2(0.,1.5))-p;
 normal=normalize(cross(tangent,vertical));
 pos=p;
 vec2 f=normalize(photo-vec2(896.,1093.));
 fibre=normalize(f.x*tangent+f.y*vertical);
 response=vec2(beat.x+beat.y*min(1.2,length(photo-vec2(900.,1090.))*.00140),pose.w);
 vec2 pt=frame.xy+p.xy*frame.zw;
 gl_Position=vec4(pt,clamp(-p.z*.001,-.9,.9),1.);
}`;
const F='#version 300 es\n'+`
precision highp float;
in vec2 tc;
in vec3 normal;
in vec3 pos;
in vec3 fibre;
in vec2 response;
uniform sampler2D rawMap;
uniform sampler2D clothMap;
uniform highp int part;
uniform vec2 lens;
out vec4 frag;
float sq(float x){return x*x;}
void main(){
 vec4 mat=texture(clothMap,tc);
 vec2 p=tc*vec2(1128.,1772.)+vec2(78.,122.);
 float density=max(length(dFdx(p)),length(dFdy(p)));
 vec3 c=mat.rgb;
 float ink=max(c.b,max(c.r,c.g));
 if(ink<.004){frag=vec4(0.,0.,0.,1.);return;}
 vec3 N=normalize(normal);
 vec3 V=normalize(vec3(-pos.xy*.00025,1.));
 vec3 T=normalize(fibre);
 vec3 H=normalize(normalize(vec3(.49+lens.x,-.46+lens.y,1.26))+V);
 float facing=dot(H,N);
 float directional=dot(T,H);
 float delta=response.x;
 float groove=(mat.a-.5)*.21;
 float lap=smoothstep(.035,.34,c.b-c.r*.68);
 float tilt=(facing-.945)*2.2+directional*.38+groove;
 float spectrum=exp(-sq((tilt+.095)*3.2));
 float corona=exp(-sq((tilt-.016)*6.5));
 float shift=clamp((spectrum-.48)*.14+delta*.58+response.y*.043,-.14,.14);
 float sweep=.955+.065*spectrum+.065*corona+delta*.68;
 float nearField=clamp(.5+.5*N.y+.28*N.x,.04,1.);
 vec3 glaze=vec3(.94,1.+shift,.995-shift*.18);
 c*=mix(vec3(1.),glaze*sweep,lap);
 c+=vec3(.008,.027,.048)*lap*corona*nearField;
 float high=smoothstep(.15,.72,mat.r);
 c+=c*high*(.07*response.y+.068*corona-.05);
 // Replace the missing top octave at high magnification with high-pass
 // samples from the photographed scale bed. Both windows lie on the
 // membrane. Their long axis follows the local vein fan. Nothing moves
 // relative to the underlying scale, even when the wing folds.
 vec2 d=(p-vec2(904.,1115.))*vec2(-1.,1.);
 float radius=length(d);
 float theta=atan(d.y,d.x);
 vec2 comb=vec2(radius,theta*(320.+radius*.24));
 float resolve=1.-smoothstep(.29,.92,density);
 float coat=lap*resolve*(1.-smoothstep(.17,.55,c.r))*smoothstep(.075,.4,c.b);
 if(coat>.001){
   vec2 band1=comb*vec2(2.94,3.18)+vec2(.18*comb.y,7.5*sin(comb.x*.043)+.07*comb.x);
   vec2 band2=comb*vec2(1.67,2.24)+vec2(.23*comb.y,6.8*sin(comb.x*.028)-.12*comb.x);
   vec2 q1=1.-abs(fract(band1/vec2(380.,130.))*2.-1.);
   vec2 q2=1.-abs(fract(band2/vec2(452.,160.))*2.-1.);
   vec2 grain1=(vec2(301.,933.)+q1*vec2(190.,65.)-vec2(78.,122.))/vec2(1128.,1772.);
   vec2 grain2=(vec2(365.,1084.)+q2*vec2(226.,80.)-vec2(78.,122.))/vec2(1128.,1772.);
   vec4 cut1=textureLod(clothMap,grain1,.37);
   vec4 cut2=textureLod(clothMap,grain2,.38);
   vec2 freq=clamp(vec2(cut1.a,cut2.a)-.5,vec2(-.089),vec2(.089));
   freq*=1.-smoothstep(vec2(.063),vec2(.21),vec2(cut1.r,cut2.r));
   float brush=dot(freq,vec2(.91,.46));
   c*=1.+coat*(brush*(.89+.28*corona)+.119*(mat.a-.5));
 }

 // Taper each photographed margin along its own oblique profile.
 float rim=1.;
 float grain=clamp((mat.a-.5)*11.,-1.,1.);
 if(part==0){
    float l=clamp((p.y-900.)/435.,-.18,1.25);
    float edge=90.+max(l,0.)*82.+59.*l*l+6.5*sin(p.y*.064)+2.3*sin(p.y*.141);
    rim=smoothstep(-5.,47.,p.x-edge+grain*13.);
    rim*=smoothstep(79.,100.,p.x);
 }else if(part==2){
    float v=clamp((p.y-128.)*.00123,.0,1.);
    float edge=1199.-67.*v*v+6.*sin(.045*p.y)+3.1*sin(.134*p.y);
    rim=smoothstep(-1.,46.,edge-p.x+grain*5.)*smoothstep(127.,175.,p.y); rim*=1.-.29*smoothstep(255.,530.,p.y);
    rim*=smoothstep(0.,15.,1206.-p.x);
    c*=vec3(.97,1.1,1.19);
 }else if(part==5){
    float k=clamp((p.y-832.)/556.,.0,1.);
    float edge=86.+139.*(1.-k)*(1.-k)+41.*k+9.*sin(.038*p.y)+3.*sin(.101*p.y);
    rim*=smoothstep(0.,57.,p.x-edge+grain*10.)*smoothstep(84.,107.,p.x);
    rim*=smoothstep(8.,100.,848.-p.x);
    c*=vec3(.38,.63,.81)*(.44+.60*k);
 }else if(part==1||part==4){
    float yedge=max(1843.,1893.-.0017*sq(p.x-860.))+5.*sin(.03*p.x)+1.5*grain;
    rim*=smoothstep(0.,24.,yedge-p.y); rim*=1.-.91*(1.-smoothstep(507.,625.,p.x))*smoothstep(1531.,1658.,p.y);
    rim*=1.-(1.-smoothstep(546.,602.,p.x))*smoothstep(1692.,1728.,p.y);
    if(part==4){
      float f=smoothstep(1170.,1830.,p.y);
      float clip=394.+38.*cos(p.y*.008)+31.*sin(f*4.2)+108.*smoothstep(1450.,1740.,p.y);
      rim*=smoothstep(clip,clip+109.,p.x+grain*4.);
      c*=vec3(.53,.65,.9)*(.77+.26*f);
    }
 }
 if(part==6)c*=vec3(1.12,1.02,.94);
 if(part==3)c*=smoothstep(25.,54.,length(p-vec2(900.,1090.)));
 c*=rim;
 frag=vec4(c,1.);
}`;
// The magnification pass is done once. A four-lobed cubic filter retains
// the real dark vein boundaries without inventing light streaks or flecks.
const QUAD=`#version 300 es
precision highp float;
out vec2 uv;
void main(){
 vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 uv=p;gl_Position=vec4(2.*p-1.,0.,1.);
}`;
const BAKE=`#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D rawMap;
out vec4 frag;
vec4 kernel(float t){
 float s=t*t, u=s*t;
 return vec4(-.5*t+s-.5*u,1.-2.5*s+1.5*u,.5*t+2.*s-1.5*u,-.5*s+.5*u);
}
void main(){
 vec2 wh=vec2(textureSize(rawMap,0));
 vec2 at=uv*wh-.5,i=floor(at),f=fract(at);
 vec4 ax=kernel(f.x),ay=kernel(f.y);
 vec2 mid=vec2(ax.y+ax.z,ay.y+ay.z);
 vec2 t=vec2(ax.z,ay.z)/mid;
 vec2 lo=(i-.5)/wh,hi=(i+2.5)/wh,cen=(i+.5+t)/wh;
 vec3 c=
 (texture(rawMap,lo).rgb*ax.x+texture(rawMap,vec2(cen.x,lo.y)).rgb*mid.x+texture(rawMap,vec2(hi.x,lo.y)).rgb*ax.w)*ay.x+
 (texture(rawMap,vec2(lo.x,cen.y)).rgb*ax.x+texture(rawMap,cen).rgb*mid.x+texture(rawMap,vec2(hi.x,cen.y)).rgb*ax.w)*mid.y+
 (texture(rawMap,vec2(lo.x,hi.y)).rgb*ax.x+texture(rawMap,vec2(cen.x,hi.y)).rgb*mid.x+texture(rawMap,hi).rgb*ax.w)*ay.w;
 c=max(c,vec3(0.));
 vec3 small=textureLod(rawMap,uv,1.16).rgb;
 vec3 body=textureLod(rawMap,uv,3.46).rgb;
 float fine=dot(c-small,vec3(.11,.51,.38));
 float cover=smoothstep(.025,.225,body.b-body.r*.74+body.g*.26);
 float wet=smoothstep(.04,.53,c.g*.4+c.b*.6);
 float sheen=smoothstep(.24,.79,c.r);

 float support=smoothstep(.02,.3,c.b-c.r);
 c+=clamp((c-small)*.27,vec3(-.036),vec3(.034))*cover;
 c*=mix(vec3(.835,.984,1.04),vec3(1.),sheen);
 c=mix(c,c*vec3(1.04,.965,1.018),support);
 c*=.43+.57*cover;
 c+=vec3(.003,.008,.009)*support*wet;
 c*=1.-.16*sheen*cover;
 float magenta=smoothstep(.025,.22,c.r-c.g);
 c=mix(c,vec3(.58,.82,1.)*dot(c,vec3(.37,.29,.34)),magenta);
 float clean=1.-smoothstep(.017,.097,max(small.r,c.r));
 frag=vec4(c,.5+clamp(fine*3.5,-.5,.5)*clean);
}`;
function createGL(gl,image){
 const owned={vao:[],tex:[],buffers:[],programs:[]};
 const program=(a,b)=>{
   const p=gl.createProgram();
   for(const [kind,source] of [[gl.VERTEX_SHADER,a],[gl.FRAGMENT_SHADER,b]]){
     const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
     if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
     gl.attachShader(p,s);gl.deleteShader(s);
   }
   gl.linkProgram(p);
   if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
   owned.programs.push(p);return p;
 };
 const p=program(V,F),bake=program(QUAD,BAKE),loc={};
 for(const k of ['frame','view','pose','beat','tilt','lens','part','clothMap','rawMap','breath'])loc[k]=gl.getUniformLocation(p,k);
 const raw=document.createElement('canvas');raw.width=SIZE[0];raw.height=SIZE[1];
 const ctx=raw.getContext('2d',{alpha:false});
 const sx=(image.naturalWidth||image.width)/1284,sy=(image.naturalHeight||image.height)/2778;
 
 const clean=(x,y,w,h)=>ctx.drawImage(image,x*sx,y*sy,w*sx,h*sy,x-ORIGIN[0],y-ORIGIN[1],w,h);
 clean(78,122,1128,1422);
 clean(596,1544,554,312);
 clean(480,1544,116,184);
 clean(695,1856,311,38);
 // The only missing piece of the blue margin was under lettering. Continue
 // adjacent lamellae through diminishing, staggered strips from the clean atlas.
 for(let i=0;i<111;i++){
   const row=1544-ORIGIN[1]+i;
   const u=i/111;
   const x0=325-ORIGIN[0],w=480-325;
   ctx.globalAlpha=(1-u)**1.15;
   ctx.drawImage(raw,x0+u*96,1421-Math.floor(i*.666),w,1,x0,row,w,1);
 }
 
 ctx.globalAlpha=1;
 // Non-reflective down on the thorax and a few catching edges on the
 // antennae. Its patch occupies the otherwise unused upper-left black.
 function down(){
   let key=50103;
   const rnd=()=>{key=(Math.imul(1664525,key)+1013904223)>>>0;return key/4294967296};
   ctx.save();ctx.translate(433-78,398-122);ctx.scale(1/.73,1/.73);ctx.lineCap="round";
   function line(x,y,u,v,w,hue){
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.lineWidth=w;ctx.strokeStyle=hue;ctx.stroke();
   }
   function fill(x,y,a,b,col){
      ctx.beginPath();ctx.ellipse(x,y,a,b,0,0,Math.PI*2);ctx.fillStyle=col;ctx.fill();
   }
   function jet(x,y,x1,y1,x2,y2,x3,y3,hue,w){
      ctx.beginPath();ctx.moveTo(x,y);ctx.bezierCurveTo(x1,y1,x2,y2,x3,y3);ctx.strokeStyle=hue;ctx.lineWidth=w;ctx.stroke();
   }
   for(const s of [-1,1]){
      const z=s>0?1:.88;
      jet(7*s,-27,19*s,-78,77*s,-122*z,119*s,-152*z,'#143352',1.7);
      jet(6*s,-27,18*s,-77,76*s,-121*z,118*s,-151*z,'#627f92',.72);
      jet(106*s,-143*z,111*s,-146*z,115*s,-148*z,119*s,-152*z,'#416284',2.5);
      jet(107*s,-142.5*z,112*s,-146*z,116*s,-148*z,119*s,-152*z,'#709bc2',.7);
   }
   for(let y=13;y<167;y+=.62){
      let t=(y-13)/154,rad=(13.7-4.3*t)*Math.sqrt(Math.max(0,1-Math.pow(t,9))),u=4.6*t*t;
      const rib=.66+.34*Math.pow(Math.max(.0,Math.cos(y*.43)),19);
      line(u-rad,y,u+rad,y,1.1,'rgb(2,6,10)');
      for(let i=0;i<29;i++){
         let span=(rnd()-.5)*2,xe=span*rad+u,bright=.86*Math.exp(-((span+.62)**2)*24)+.42*Math.exp(-((span-.86)**2)*90)+.14;
         line(xe,y,xe+.44*span,y+1+rnd()*.74,.66,'rgba(79,121,163,'+((.115+rnd()*.38)*bright*rib)+')');
      }
   }
   for(let i=0;i<10;i++){
     const y=39+i*12.3,r=13-i*.48,x=.054*i*i;
     jet(x-r,y-1,x-r*.38,y+3,x+r*.42,y+2.3,x+r,y,'#07101e',1.51);
     jet(x-r,y+.1,x-r*.38,y+4,x+r*.42,y+3.4,x+r,y+1,'#263c50',.55);
   }

   for(const side of [-1,1]){
     for(let j=0;j<220;j++){
       const distance=8+rnd()*39;
       const dir=side*(j%2?.74:-.65)+(rnd()-.5)*.43;
       const x=side*distance*Math.cos(dir),y=5+distance*Math.sin(dir);
       const shade=.025+.085*rnd()**2;
       line(x,y,x+side*11*Math.cos(dir),y+11*Math.sin(dir),.38+rnd()*.67,'rgba(41,93,149,'+shade+')');
     }
   }
   fill(.8,6,19,38,'#04070e');fill(0,-23,15,13,'#070e1a');
   for(const s of [-1,1]){
      fill(10.2*s,-26,6.1,8.7,'#102948');fill(10.2*s,-26.7,5.3,7.5,'#071522');
      fill(10.2*s-1,-29.3,1.8,2.5,'#396083');fill(10.2*s-1,-30,.89,.89,'#6e9aba');
   }
   for(let i=0;i<6300;i++){
     const q=Math.sqrt(rnd()),ang=rnd()*2*Math.PI;
     const x=Math.cos(ang)*q*18.8,y=Math.sin(ang)*q*28.6+6;
     const dir=x*.19+(rnd()-.5)*1.7;
     const lit=.32+.42*Math.exp(-((x+9)**2)*.09)+.26*Math.exp(-((x-14)**2)*.15);
     const alpha=(.07+rnd()*.46)*lit;
     line(x,y,x+dir,y+2.5+rnd()*6,.32+.7*rnd(),rnd()<.36?'rgba(6,9,14,.74)':'rgba(79,120,151,'+alpha+')');
   }
   ctx.restore();
 }
 down();
 const texture=(slot,size,src)=>{
   const obj=gl.createTexture();gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,obj);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   if(src){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);gl.generateMipmap(gl.TEXTURE_2D)}
   else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,size[0],size[1],0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   owned.tex.push(obj);return obj;
 };
 gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
 const source=texture(0,SIZE,raw),factor=gl.getParameter(gl.MAX_TEXTURE_SIZE)>=3544?2:1;
 const dims=SIZE.map(x=>x*factor),cloth=texture(1,dims);
 gl.disable(gl.DITHER);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);
 const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
 gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,cloth,0);
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Cannot prepare wing material');
 gl.useProgram(bake);gl.uniform1i(gl.getUniformLocation(bake,'rawMap'),0);
 gl.viewport(0,0,...dims);gl.drawArrays(gl.TRIANGLES,0,3);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fbo);
 gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,cloth);gl.generateMipmap(gl.TEXTURE_2D);
 raw.width=raw.height=1;
 const split=x=>Math.min(1424,Math.max(1123,1132+(845-x)*.505+.00037*Math.max(0,720-x)**2));
 function mesh(cols,rows,x0,x1,v0,v1){
   const points=[],idx=[];
   for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
     const u=x0+(x1-x0)*x/cols;
     const lo=v0?v0:split(u),hi=v1?v1:split(u);
     points.push(u,lo+(hi-lo)*y/rows);
     let a=y*(cols+1)+x;
     if(x<cols&&y<rows)idx.push(a,a+1,a+cols+1,a+cols+1,a+1,a+cols+2);
   }
   const vao=gl.createVertexArray();gl.bindVertexArray(vao);owned.vao.push(vao);
   for(const [type,data] of [[gl.ARRAY_BUFFER,new Float32Array(points)],[gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx)]]){
     const bb=gl.createBuffer();owned.buffers.push(bb);gl.bindBuffer(type,bb);gl.bufferData(type,data,gl.STATIC_DRAW);
   }
   gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
   return {vao,count:idx.length};
 }
 const meshes=[
   mesh(142,92,78,851,719,0),mesh(124,120,312,1090,0,1894),
   mesh(104,147,851,1206,122,935),mesh(50,38,851,1206,935,0),mesh(124,120,312,1090,0,1894),mesh(142,92,78,851,719,0),mesh(49,55,219,640,163,665)
 ];
 gl.bindVertexArray(null);gl.useProgram(p);gl.uniform1i(loc.rawMap,0);gl.uniform1i(loc.clothMap,1);
 const dispose=()=>{
   for(const a of owned.vao)gl.deleteVertexArray(a);
   for(const a of owned.buffers)gl.deleteBuffer(a);
   for(const a of owned.tex)gl.deleteTexture(a);
   for(const a of owned.programs)gl.deleteProgram(a);
 };
 return {p,loc,source,cloth,meshes,dispose};
}
const {sin,cos,exp,min,max,PI}=Math;
const limit=(x,l,h)=>min(h,max(l,x));
window.TideScenes=window.TideScenes||{};
window.TideScenes.wing=canvas=>{
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
 const image=window.TideAssets&&window.TideAssets.wing;
 if(!gl||!image)throw Error('Wing requires WebGL 2 and its reference texture');
 let state=createGL(gl,image),disposed=false;
 const render=({t=0,wind=1,depth=1,x=0,y=0,taps=[]}={})=>{
   const w=canvas.width,h=canvas.height;if(disposed||gl.isContextLost()||!w||!h)return;
   const {p,loc:l,meshes,source,cloth}=state;
   const phase=((Math.round(t*1e6)%20000000)+20000000)%20000000*(2*PI/20000000);
   const scale=limit(.68+.32*wind,.44,1.40),dx=limit(x*depth,-1.5,1.5),dy=limit(y*depth,-1.5,1.5);
   const a=phase,breathing=.74*sin(3*a+.52)+.26*sin(6*a-1.25);
   const rise=.81*sin(2*a-.19)+.19*sin(5*a+.33);
   const drift=.71*sin(a+.6)+.29*cos(3*a-.8);
   const aspect=w/h;
   const height=max(1880,3020/aspect),width=height*aspect;
   const flip=1,root=.489,rootY=.528;
   const angle=-.079,c=cos(angle),s=sin(angle);
   gl.viewport(0,0,w,h);gl.disable(gl.DITHER);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
   gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,source);
   gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,cloth);
   gl.useProgram(p);gl.uniformMatrix2fv(l.view,false,[c,s,-s,c]);
   gl.uniform4f(l.frame,(root*2-1)*flip,1-rootY*2,flip*2/width,-2/height);
   gl.uniform2f(l.tilt,.018*dx+.0045*drift,.015*dy+.0038*rise);
   gl.uniform2f(l.breath,.68*drift*scale,.94*breathing*scale);
   gl.uniform2f(l.lens,.15*dx+.128*sin(a+.1),.12*dy+.084*sin(2*a-1.18));
   // Separate physical joints, span-dependent inertia and local recoil.
   gl.enable(gl.BLEND);gl.blendEquation(gl.MAX);gl.blendFunc(gl.ONE,gl.ONE);
   for(const id of [4,5,2,1,0,3,6]){
     let impulse=0;
     for(const e of taps){
       if(!e||e.age<0||e.age>3)continue;
       const u=(id===2||id===5)?.76:id===4?.78:id===1?.412:.272,v=(id===2||id===5)?.25:id===4?.56:id===1?.744:.45;
       const d=Math.hypot((e.x-u)*1.4,e.y-v),age=e.age-.19*d;
       if(age>0)impulse+=exp(-age*2.2-d*1.8)*sin(8.2*age);
     }
     impulse=limit(impulse,-1,1);
     const sec=id===1||id===4,far=id===2||id===4||id===5;
     const ph=id===4?.46:sec?-.29:far?.73:0;
     const wave=.56*sin(2*a+.13+ph)+.27*sin(3*a-.61+ph)+.17*cos(5*a+ph);
     const tail=.7*sin(2*a-.54+ph)+.3*sin(4*a-1.6+ph);
     const r=(far?.109:sec?.086:.121)*wave*scale+.035*impulse;
     const lag=(far?.021:sec?.015:.026)*(tail-wave)*scale;
     const twist=.029*sin(2*a+.18+ph)*scale+.009*dx;
     const rot=(sec?-.020:far?-.022:.019)*(.6*rise+.4*wave)*scale+.009*impulse;
     const tip=(sec?-.0048:.0063)*tail*scale;
     const glint=.7*sin(2*a-.53+ph)+.3*sin(5*a+1.3+ph);
     gl.uniform2f(l.beat,r,lag);gl.uniform4f(l.pose,twist,rot,tip,glint);
     gl.uniform1i(l.part,id);gl.bindVertexArray(meshes[id].vao);
     gl.drawElements(gl.TRIANGLES,meshes[id].count,gl.UNSIGNED_SHORT,0);
   }
   gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
 };
 function lost(e){e.preventDefault()}
 function restored(){if(!disposed)state=createGL(gl,image)}
 canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 return {render,dispose(){
   if(disposed)return;disposed=true;
   canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);
   if(!gl.isContextLost())state.dispose();
 }};
};
})();





;
/* Wide canopy. The complete vertical source runs from blue sky at the top
   through the fork and exposed roots to the last strip of grass at the foot. */
;(()=>{
'use strict';
const all=window.TideScenes=window.TideScenes||{};
const vertex=`#version 300 es
precision highp float;
out vec2 st;
void main(){
  st=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(st*2.-1.,0.,1.);
}`;
const both=`#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 st;
out vec4 colour;
const vec2 size=vec2(1644.444444,925.);
const vec2 outer=vec2(16.,14.);
const vec2 total=size+2.*outer;
const vec2 dims=vec2(448.,925.);
const vec2 c0=vec2(682.,0.);
const vec3 weights=vec3(.2126,.7152,.0722);
float luma(vec3 c){return dot(c,weights);}
float sq(float p){return p*p;}
float bell(vec2 d){return exp(-dot(d,d));}
float unit(float x){return clamp(x,0.,1.);}
float hash(vec2 point){
  vec3 q=fract(vec3(point.xyx)*vec3(.13124,.1761,.1538));
  q+=dot(q,q.yzx+31.32);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
mat2 rot(float z){float c=cos(z),s=sin(z);return mat2(c,s,-s,c);}
`;
const compose=both+`
uniform sampler2D photo;
uniform int sectors;
vec3 inputPixel(vec2 u){
  return textureLod(photo,clamp(u/dims,vec2(.0008),vec2(.9992)),0.).rgb;
}
float green(vec3 c){
  return smoothstep(.0,.076,c.g-.56*c.r-.436*c.b);
}
float blue(vec3 c){
  return smoothstep(.01,.153,c.b-c.r)*smoothstep(.005,.117,c.b-.92*c.g);
}
float fBm(vec2 q){
  return .51*noise(q)+.27*noise(q*2.17+7.6)+.132*noise(q*4.26-9.1)+.088*noise(q*9.48+2.2);
}
float stroke(vec2 p,vec2 a,vec2 b,float r,float end,float blur){
  vec2 v=b-a;
  float f=unit(dot(p-a,v)/dot(v,v));
  return 1.-smoothstep(-blur,blur,length(p-a-f*v)-mix(r,end,f));
}
float timber(vec2 p){
  if(p.x<0.||p.x>448.)return 0.;
  float a=stroke(p,vec2(242.,859.),vec2(225.,658.),91.,60.,14.);
  a=max(a,stroke(p,vec2(227.,670.),vec2(235.,504.),58.,43.,16.));
  a=max(a,stroke(p,vec2(235.,510.),vec2(201.,358.),45.,43.,14.));
  a=max(a,stroke(p,vec2(208.,394.),vec2(109.,290.),36.,21.,14.));
  a=max(a,stroke(p,vec2(202.,370.),vec2(232.,240.),44.,26.,11.));
  a=max(a,stroke(p,vec2(214.,262.),vec2(217.,127.),24.,19.,8.));
  a=max(a,stroke(p,vec2(216.,130.),vec2(268.,-13.),19.,25.,9.));
  a=max(a,stroke(p,vec2(226.,250.),vec2(343.,166.),23.,20.,9.));
  a=max(a,stroke(p,vec2(323.,186.),vec2(423.,81.),22.,14.,8.));
  a=max(a,stroke(p,vec2(327.,174.),vec2(451.,131.),18.,8.,6.));
  a=max(a,stroke(p,vec2(320.,190.),vec2(359.,250.),11.,8.,5.));
  a=max(a,stroke(p,vec2(256.,294.),vec2(343.,308.),6.,5.,5.));
  if(p.y<155.)a=max(a,stroke(p,vec2(208.,107.),vec2(117.,-3.),10.,15.,7.));
  return a;
}
vec3 clearSky(vec2 p){
  float high=smoothstep(222.,575.,p.y);
  float low=smoothstep(635.,880.,p.y);
  vec3 c=mix(vec3(.108,.321,.459),vec3(.091,.456,.648),high);
  c=mix(c,vec3(.038,.316,.449),low);
  float east=smoothstep(680.,1620.,p.x);
  vec2 z=vec2(p.x*.0021,(p.y+.044*p.x)*.0071);
  float grains=fBm(z+vec2(9.3,-3.7));
  float coarse=fBm(z*vec2(.73,.88)+23.);
  float haze=smoothstep(.39,.85,grains*.72+coarse*.28);
  float layer=bell(vec2((p.x-375.)/685.,(p.y-685.)/188.));
  c+=vec3(.042,.076,.089)*east;
  c+=vec3(.158,.134,.104)*(.34+.77*layer)*haze;
  c+=vec3(.064,.059,.041)*bell((p-vec2(1307.,598.))/vec2(449.,277.));
  c+=.052*(coarse-.48);
  float thread=bell(vec2((p.x-455.)/570.,(p.y+.078*p.x-755.)/28.));
  float cirrus=bell(vec2((p.x-1392.)/370.,(p.y-.013*p.x-631.)/41.));
  c+=vec3(.086,.081,.071)*(thread*(.25+.96*grains)+cirrus*.51*coarse);
  return c;
}
struct View{vec2 p;float edge;float crinkle;};
void bough(inout vec3 base,View view,vec2 target,vec2 donor,float zoom,float angle,vec2 width,vec3 tint,float key){
  vec2 off=view.p-target;
  if(any(greaterThan(abs(off),width*1.35)))return;
  vec2 t=rot(-angle)*(off/zoom);
  vec2 sampleAt=donor+t;
  float clip=min(min(sampleAt.x,448.-sampleAt.x),min(sampleAt.y,925.-sampleAt.y));
  if(clip<=.65)return;
  vec2 delta=off/width;
  float cut=dot(delta,delta)+view.edge*.31+view.crinkle*.12;
  if(cut>1.2)return;
  vec3 c=inputPixel(sampleAt);
  float edge=(1.-smoothstep(.61,1.135,cut))*smoothstep(.45,24.,clip+5.*view.edge+2.4*view.crinkle);
  float solid=timber(sampleAt);
  float upright=smoothstep(118.,165.,sampleAt.x)*(1.-smoothstep(284.,315.,sampleAt.x))*smoothstep(205.,373.,sampleAt.y);
  edge*=1.-max(solid,upright)*(1.-green(c)*smoothstep(.085,.32,luma(c))); 
  float d=blue(c);
  float aperture=key>.5?smoothstep(.06,.23,c.b-1.04*c.g)*(1.-green(c)):0.;
  float openness=smoothstep(.025,.23,c.b-c.r)*smoothstep(.008,.114,c.b-c.g*.934);
  float trans=clamp(max(openness,aperture)*key,0.,1.);
  float opacity=edge*(1.-trans);
  vec3 outColour=c*tint;
  if(key>0.)outColour=mix(outColour,outColour*vec3(1.04,1.065,.89),d*.57);
  base=mix(base,outColour,opacity);
}
vec3 extendCrown(vec2 p,vec3 sky,float seam,float wrinkle){
  View v=View(p,seam,wrinkle);
  vec3 c=sky;
  // Photographic groups in the far canopy. The areas of blue behind them
  // are optically open, so the crown keeps its small broken leaf contours.
  float rise=441.+31.*sin(p.x*.0061+.35)+17.*sin(p.x*.0181+.73);
  float ceiling=1.-smoothstep(rise-135.,rise+23.,p.y+seam*27.);
  if(ceiling>.0){
    vec3 far=vec3(.045,.116,.084);
    for(int i=0;i<sectors-8;i++){
      float t=float(i),cx=171.*t-52.+28.*sin(3.21*t+.3);
      if(abs(cx-p.x)>305.)continue;
      float r=hash(vec2(t*7.47,5.7));
      float z=3.14+.784*hash(vec2(t,13.15));
      vec2 at=vec2(cx,182.+68.*sin(t*5.16));
      vec2 q=vec2(77.,197.)+rot((r-.5)*1.33)*(p-at)/z;
      float space=min(161.-q.x,q.x);
      float show=smoothstep(.85,43.,space+seam*7.)*smoothstep(2.,25.,q.y);
      far=mix(far,inputPixel(q)*(.81+.183*r),show);
    }
    c=mix(c,far,ceiling);
  }
  if(p.x<874.){
    bough(c,v,vec2(85.,357.),vec2(69.,360.),2.42,.194,vec2(298.,385.),vec3(.94,1.026,.91),.997);
    bough(c,v,vec2(273.,261.),vec2(83.,294.),2.58,.74,vec2(277.,231.),vec3(.83,.98,.86),.92);
    bough(c,v,vec2(567.,298.),vec2(66.,342.),2.07,-.23,vec2(252.,235.),vec3(.91,1.,.91),.986);
    bough(c,v,vec2(366.,289.),vec2(63.,349.),1.96,-.73,vec2(282.,287.),vec3(.72,.82,.85),.998);
    bough(c,v,vec2(385.,83.),vec2(362.,269.),2.07,.19,vec2(224.,272.),vec3(.75,.96,.87),.98);
    bough(c,v,vec2(717.,102.),vec2(54.,118.),2.02,.131,vec2(271.,238.),vec3(.91,.96,.93),.47);
    bough(c,v,vec2(170.,78.),vec2(371.,68.),2.55,-.32,vec2(289.,291.),vec3(.80,.91,.91),.94);
    bough(c,v,vec2(481.,31.),vec2(363.,42.),2.34,-.7,vec2(215.,193.),vec3(.74,.855,.85),.76);
    bough(c,v,vec2(35.,68.),vec2(95.,263.),1.87,-.6,vec2(229.,247.),vec3(.89,.97,.96),.91);
    bough(c,v,vec2(640.,270.),vec2(68.,281.),1.58,-.65,vec2(227.,286.),vec3(.84,1.06,.99),.92);
    bough(c,v,vec2(137.,215.),vec2(352.,321.),1.58,.817,vec2(227.,156.),vec3(.87,.916,.82),.94);
    bough(c,v,vec2(661.,563.),vec2(94.,627.),1.64,.18,vec2(197.,138.),vec3(.91,.95,.94),.998);
    bough(c,v,vec2(44.,399.),vec2(75.,350.),1.86,-.315,vec2(183.,236.),vec3(.82,.927,.93),.99);
  }
  if(p.x>985.){
    bough(c,v,vec2(1166.,162.),vec2(366.,272.),2.42,.152,vec2(269.,369.),vec3(.91,.94,.91),.87);
    bough(c,v,vec2(1591.,226.),vec2(85.,254.),2.52,-.33,vec2(316.,309.),vec3(.84,1.024,.89),.79);
    bough(c,v,vec2(1448.,365.),vec2(67.,341.),2.72,.65,vec2(369.,318.),vec3(.94,.994,.88),.99);
    bough(c,v,vec2(1288.,420.),vec2(61.,346.),1.97,-.24,vec2(273.,211.),vec3(.74,.94,.86),.98);
    bough(c,v,vec2(1220.,446.),vec2(383.,558.),1.77,.254,vec2(164.,272.),vec3(.84,.968,1.02),.992);
    bough(c,v,vec2(1137.,87.),vec2(310.,68.),1.69,.074,vec2(234.,235.),vec3(.91,1.056,.92),.522);
    bough(c,v,vec2(1480.,108.),vec2(373.,325.),2.56,.72,vec2(310.,336.),vec3(.91,1.015,.89),.91);
    bough(c,v,vec2(1595.,52.),vec2(350.,65.),2.23,-.83,vec2(212.,208.),vec3(.95,1.04,.85),.94);
    bough(c,v,vec2(1171.,288.),vec2(377.,366.),1.73,.38,vec2(224.,170.),vec3(.98,1.036,.936),.955);
    bough(c,v,vec2(1398.,368.),vec2(79.,239.),2.15,-.93,vec2(226.,215.),vec3(.85,.96,.92),.916);
    bough(c,v,vec2(1630.,430.),vec2(59.,344.),1.89,-.44,vec2(267.,228.),vec3(.83,.93,.926),.997);
  }
  return c;
}
vec3 tips(vec2 p,vec3 body,vec3 sky,float n,float f){
  // Soft-needled outer fans are sampled above the motion-blurred
  // band. Their exposed silhouettes keep their photographed sky holes.
  if(p.y<190.)return body;
  float r=1.-smoothstep(671.,805.,p.x)+smoothstep(1052.,1141.,p.x);
  float edge=414.+29.*sin(p.x*.0082-.61)+28.*sin(p.x*.0149-.74)+20.*cos(p.x*.00615)+90.*smoothstep(1060.,1531.,p.x);
  vec3 trees=mix(body,sky,smoothstep(edge-46.,edge+31.,p.y+23.*n+12.*f));
  if(p.y<edge+229.){
    for(int i=0;i<sectors-3;i++){
      float k=float(i);
      float cx=113.*k-23.+33.*cos(k*2.33-.24);
      float shift=p.x-cx;
      if(abs(shift)>174.)continue;
      float h=hash(vec2(k+11.,51.));
      float tilt=hash(vec2(k,83.))-.5;
      float flurry=hash(vec2(217.1,k));
      float z=1.61+1.01*hash(vec2(k*2.51,5.));
      float baseline=422.+29.*sin(cx*.0082-.61)+28.*sin(cx*.0149-.74)+20.*cos(cx*.00615)+90.*smoothstep(1060.,1531.,cx);
      float east=smoothstep(1107.,1364.,cx);
      float angle=1.58*tilt+east*(.56+1.23*flurry);
      vec2 off=p-vec2(cx,baseline+100.*h-35.+38.*cos(1.89*k));
      vec2 d=rot(angle)*(off/z);
      vec2 q=vec2(57.+(h-.5)*13.,376.+4.*h)+d;
      if(q.x<.4||q.x>=124.||q.y<235.||q.y>451.)continue;
      float rim=min(q.x,124.-q.x);
      float top=smoothstep(288.,353.,q.y+10.*n+23.*flurry);
      float taper=1.-smoothstep(407.,448.,q.y+4.*n+3.*f);
      float canopy=smoothstep(.45,30.,rim+5.*n+2.2*f)*top*taper;
      canopy*=1.-smoothstep(83.,168.,abs(shift)+13.*n);
      canopy*=1.-smoothstep(63.,156.,off.y+19.*n);
      canopy*=1.-smoothstep(edge+109.,edge+226.,p.y+11.*n);
      float open=1.-smoothstep(84.,119.,q.x)*(1.-smoothstep(327.,392.,q.y));
      vec3 sample0=inputPixel(q);
      float t=1.-smoothstep(.026,.249,sample0.b-sample0.r)*smoothstep(.009,.112,sample0.b-.96*sample0.g);
      vec3 ink=sample0*vec3(.82+.16*h,.89+.17*h,.814+.14*h);
      t*=.78+.22*flurry;
      t*=1.-.45*(1.-smoothstep(.02,.132,luma(sample0)))*(1.-smoothstep(320.,369.,q.y));
      trees=mix(trees,ink,t*canopy*open);
    }
  }
  return mix(body,trees,clamp(r,0.,1.));
}
vec3 meadow(vec2 p,vec3 bg,float grit){
  if(p.y<752.)return bg;
  float hill=8.4*sin(.0053*p.x-.52)+6.63*cos(.0098*p.x+.27)+16.*sin(.0024*p.x-.57);
  float grass=839.+hill+.87*grit;
  float wear=fBm(vec2(p.x*.034,p.y*.049))-.5;
  float silhouette=smoothstep(-2.,1.25,p.y-grass+wear*15.);
  vec3 c=mix(bg,vec3(.022,.051,.029)+wear*vec3(.027,.048,.022),silhouette);
  // Overlapping swatches progressively expose different clumps under the tree.
  for(int i=0;i<sectors;i++){
    float k=float(i),px=k*94.-17.+17.*sin(k*1.77);
    float side=p.x-px;
    if(abs(side)>164.)continue;
    float choice=hash(vec2(k+.1,97.));
    float far=choice>.412?1.:0.;
    float stretch=1.72+.71*hash(vec2(k,5.65));
    float tilt=(hash(vec2(k,46.1))-.5)*.28;
    vec2 centre=mix(vec2(61.,849.),vec2(396.,844.),far);
    float baseY=grass+8.*sin(k*1.378+.165);
    vec2 q=centre+vec2(side/stretch,(p.y-baseY)/(1.44+.30*cos(k*3.36+1.))+tilt*side);
    if(q.y<779.)continue;
    float safe=far>.5?min(448.-q.x,q.x-344.):min(q.x,121.-q.x);
    if(safe<.6)continue;
    vec3 a=inputPixel(q);
    float key=1.-smoothstep(.027,.123,a.b-a.r)*smoothstep(.007,.058,a.b-a.g*.922);
    float m=key*smoothstep(.5,26.,safe+wear*9.+grit*2.)*smoothstep(-16.,-2.,p.y-grass+wear*13.);
    vec3 tint=mix(vec3(.94,1.,.981),vec3(.86,.96,.83),far);
    float dark=.81+.21*choice+.075*sin(p.x*.014);
    c=mix(c,a*tint*dark,m);
  }
  return c;
}
void main(){
  vec2 p=st*total-outer;
  vec2 pc=p-c0;
  float k=(fBm(p*.024)-.5)*1.65;
  float m=(noise(p*.115)-.5)*1.89;
  vec3 sky=clearSky(p);
  vec3 bg=extendCrown(p,sky,k,m);
  bg=tips(p,bg,sky,k,m);
  bg=meadow(p,bg,m);
  vec3 base=bg;
  float trunk=0.;
  float w=0.;
  if(pc.x>=0.&&pc.x<=448.){
    vec2 uv=clamp(pc,vec2(0.),dims);
    vec3 c=inputPixel(uv);
    float border=min(pc.x,448.-pc.x);
    float ragged=border+19.*k+7.2*m+12.*sin(pc.y*.0234+.07);
    float openness=blue(c);
    float extent=smoothstep(1.,18.,border)*smoothstep(-4.,64.,ragged);
    extent=max(extent,smoothstep(66.,88.,border));
    trunk=timber(uv);
    float rooted=1.-smoothstep(.0,1.,openness);
    float fade=min(1.,smoothstep(2.,58.,border)*.73+.19*rooted);
    w=max(trunk,min(extent,fade+smoothstep(45.,121.,border)));
    w*=smoothstep(-1.,6.,border);
    // Isolate the blue negative space around the trunk and match it to
    // the same sky tone across the open sides of the panorama.
    float borderSky=smoothstep(.070,.255,c.b-c.r)*smoothstep(.008,.137,c.b-.87*c.g);
    c=mix(c,sky,.46*borderSky*(1.-trunk));
    base=mix(bg,c,w);
  }
  float g=green(base),skyBlue=blue(base),l=luma(base);
  float open=smoothstep(.03,.19,l);
  vec3 lift=vec3(.018,.029,.021)*(1.-smoothstep(.065,.31,l))*smoothstep(.008,.074,l);
  base+=lift*(.57+.43*g);
  base+=vec3(.014,.016,.011)*trunk*smoothstep(.009,.06,l)*(1.-smoothstep(.14,.29,l));
  base+=vec3(.008,.022,.012)*g*(1.-smoothstep(.1,.42,l));
  base=mix(base,base*vec3(1.032,1.04,.97),.69*g);
  float edge=length((p-vec2(938.,475.))/vec2(1227.,962.));
  base*=1.-.101*edge*edge;
  float pliancy=(.42+.32*open+.38*g)*(1.-.67*skyBlue);
  float free=1.-trunk*(1.-.83*g*smoothstep(.064,.24,l));
  float under=1.-smoothstep(743.,827.,p.y);
  float activity=clamp(pliancy*free*under+.135*g*smoothstep(808.,867.,p.y)*(1.-trunk),0.,1.);
  float solidWood=trunk*(1.-smoothstep(.013,.079,base.g-.53*base.r-.47*base.b));
  if(solidWood>.76)activity=0.;
  colour=vec4(base,activity);
}
`;
// The optional local WebP caches the static photographic composition.
// Its last four adjacent strips store a quarter-resolution mobility matte.
// Neither the image nor the matte contains viewer controls or screen margins.
const unpack=both+`
uniform sampler2D photo;
void main(){
  vec2 tex=clamp(st,vec2(.0001),vec2(.9999));
  vec2 px=vec2(tex.x,tex.y*(2274./2428.));
  vec3 rgb=textureLod(photo,px,0.).rgb;
  float band=min(3.,floor(tex.y*4.));
  float y=clamp(tex.y*4.-band,.5/144.,1.-.5/144.);
  vec2 mat=vec2(.25*(band+clamp(tex.x,.0005,.9995)),(2279.+144.*y)/2428.);
  float mobility=textureLod(photo,mat,0.).g;
  colour=vec4(rgb,mobility);
}
`;
const move=both+`
uniform sampler2D landscape;
uniform float sec,wind;
uniform vec2 ratio,mouse;
uniform vec4 taps[4];
vec2 air(vec2 p,float theta,float seed){
  float u=.0051*p.x-.0022*p.y+seed;
  float w=3.*theta-u;
  float z=5.*theta-.005*p.x-.0083*p.y+.783;
  float gust=.79+.255*sin(2.*theta-.00294*p.x-.526)+.124*cos(3.*theta-.0065*p.y);
  return vec2(.93*sin(w)+.44*sin(z+.47)+.222*cos(7.*theta+.015*p.x-.009*p.y+.85),
    .44*cos(3.*theta-u*.95+.693)+.321*sin(4.*theta+.00837*p.x-.0141*p.y+.31)+.119*cos(z*2.))*gust;
}
void main(){
  vec2 view=vec2(st.x,1.-st.y);
  vec2 p=((view-.5)*ratio+.5)*size;
  vec2 uv=(p+outer)/total;
  vec4 cell=textureLod(landscape,uv,3.8);
  vec4 mass=textureLod(landscape,uv,5.65);
  float flex=cell.a*.77+mass.a*.23;
  float n=noise(p*.029),other=noise(p*.011+18.);
  float phase=(other-.5)*1.43+(n-.5)*.258;
  vec2 a=air(p,sec,phase);
  vec2 sub=vec2(sin(8.*sec+.0228*p.x-.034*p.y+4.*other),cos(7.*sec+.019*p.x+.028*p.y+4.2*n));
  float ripple=noise(p*.054+1.7);
  vec2 tips=vec2(sin(11.*sec+.037*p.x+.078*p.y+4.*ripple),cos(13.*sec-.088*p.x+.047*p.y+4.6*ripple));
  vec2 d=(a*3.86+sub*vec2(.77,.59)+tips*.229)*wind;
  for(int i=0;i<4;i++){
    vec4 q=taps[i];if(q.w<=.0)break;
    vec2 u=(view-q.xy)*vec2(1.77777,1.);
    float r=length(u);
    float t=q.z-r*.93;
    if(t>0.&&r<.55)d+=vec2(u.x+.058,u.y-.035)*sin(t*10.78)*exp(-3.44*t-12.52*r*r)*69.;
  }
  vec2 sampleUv=uv-(d+vec2(2.76,1.37)*mouse)*flex/total;
  vec3 c=texture(landscape,sampleUv).rgb;
  vec3 shade=textureLod(landscape,sampleUv,3.2).rgb;
  float lime=smoothstep(.007,.125,c.g-.56*c.r-.436*c.b);
  float light=luma(c);
  vec2 sun=air(p+vec2(248.,37.),sec-.1227,phase*.34);
  vec3 filterLight=textureLod(landscape,uv-(vec2(7.3,5.1)+sun*6.2*wind)/total,4.2).rgb;
  float dappling=(luma(filterLight)-luma(cell.rgb))*.28;
  float glow=dot(sun,vec2(.031,.024))*wind*(.51+.43*other);
  float bright=(.33+.98*lime)*flex*(.31+.67*light);
  c+=vec3(1.,.987,.703)*bright*(clamp(dappling,-.116,.14)+glow);
  c+=vec3(.88,.94,.625)*lime*(.04*(shade.g-.083)+.023*mass.g);
  colour=vec4(c,1.);
}
`;
all.canopy=canvas=>{
  const image=window.TideAssets?.canopy;
  const ext=window.TideAssets?.canopyVista;
  const ready=ext&&(ext.naturalWidth||ext.width)===4000&&(ext.naturalHeight||ext.height)===2428;
  if(!image)throw Error('The canopy photograph must be decoded first.');
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:true});
  if(!gl)throw Error('The panoramic tree requires WebGL 2.');
  const resources=[];
  const own=(what,del)=>{resources.push(()=>gl[del](what));return what};
  const make=(frag,uniforms)=>{
    const p=own(gl.createProgram(),'deleteProgram');
    for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,frag]]){
      const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);
      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p,sh);gl.deleteShader(sh);
    }
    gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    const state={p};for(const k of uniforms.split(' '))state[k]=gl.getUniformLocation(p,k);
    return state;
  };
  const tex=mip=>{
    const t=own(gl.createTexture(),'deleteTexture');
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    return t;
  };
  const vao=own(gl.createVertexArray(),'deleteVertexArray');
  const fb=own(gl.createFramebuffer(),'deleteFramebuffer');
  const pre=make(ready?unpack:compose,'photo sectors'),run=make(move,'landscape ratio mouse sec wind taps[0]');
  gl.bindVertexArray(vao);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
  const cut=document.createElement('canvas');cut.width=1143;cut.height=2360;
  if(!ready)cut.getContext('2d',{alpha:false}).drawImage(image,75,116,1143,2360,0,0,1143,2360);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  const source=tex(false);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ready?ext:cut);cut.width=cut.height=1;
  const plate=tex(true);
  const W=Math.min(4000,gl.getParameter(gl.MAX_TEXTURE_SIZE)),H=Math.round(W*953/1676.444444);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,plate,0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Unable to allocate the photograph.');
  gl.viewport(0,0,W,H);gl.useProgram(pre.p);gl.bindTexture(gl.TEXTURE_2D,source);gl.uniform1i(pre.photo,0);gl.uniform1i(pre.sectors,19);
  gl.drawArrays(gl.TRIANGLES,0,3);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.bindTexture(gl.TEXTURE_2D,plate);gl.generateMipmap(gl.TEXTURE_2D);
  const tp=new Float32Array(16);
  let ended=false;
  function render({t=0,dt=0,x=0,y=0,depth=1,wind=1,taps=[]}={}){
    const w=canvas.width,h=canvas.height;
    if(ended||w<2||h<2)return;
    gl.bindVertexArray(vao);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);
    gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,plate);gl.useProgram(run.p);
    gl.uniform1i(run.landscape,0);
    const a=w/h*9/16,travel=Math.max(0,Math.min(2,depth));
    gl.uniform2f(run.ratio,Math.min(a,1),Math.min(1,1/a));
    gl.uniform2f(run.mouse,Math.min(1,Math.max(-1,x))*travel,Math.min(1,Math.max(-1,y))*travel);
    gl.uniform1f(run.wind,Math.min(2,Math.max(0,wind)));gl.uniform1f(run.sec,((t%20+20)%20)*Math.PI*.1);
    tp.fill(0);let j=0;
    for(let i=(taps?.length||0)-1;i>=0&&j<16;i--){
      const tap=taps[i];if(!tap||tap.age<0||tap.age>3.65)continue;
      tp[j++]=tap.x;tp[j++]=tap.y;tp[j++]=tap.age;tp[j++]=1;
    }
    gl.uniform4fv(run['taps[0]'],tp);gl.drawArrays(gl.TRIANGLES,0,3);gl.bindVertexArray(null);
  }
  function dispose(){if(ended)return;ended=true;gl.bindVertexArray(null);gl.useProgram(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);while(resources.length)resources.pop()()}
  return {render,dispose};
};
})();


;
(() => {
  'use strict';
  const scenes = window.TideScenes = window.TideScenes || {};

  // Source windows (half-open): x=[18,1266), y=[120,2456), plus only
  // x=[364,892), y=[42,120) for the tip of sky. Native 1284 x 2778.
  // All measurements in the upright 1284 x 2778 photograph. The patch near
  // the tip of the opening is the only material above the main rectangle.
  function interior(image) {
    const c = document.createElement('canvas');
    c.width = 1248; c.height = 2414;
    const g = c.getContext('2d', {alpha:false,willReadFrequently:true});
    const a = (image.naturalWidth || image.width)/1284, b = (image.naturalHeight || image.height)/2778;
    function copy(x,y,w,h,i,j){g.drawImage(image,x*a,y*b,w*a,h*b,i,j,w,h);}
    copy(18,120,1248,2336,0,78);
    copy(364,42,528,78,346,0);
    // Alpha stores distance to land (source pixels). An inward scan
    // follows the unpainted horizon and the actual serrated, dark stone.
    // Under the ledges, trace the waterline independently of its reflection.
    const data=g.getImageData(0,0,1248,2414).data;
    c.width=c.height=1;
    const L=[[900,159],[919,150],[927,156],[933,160],[944,165],[958,164],[969,168],[985,166],[1000,171],[1017,171],[1030,165],[1036,161],[1047,167],[1051,163],[1060,158],[1074,139],[1088,115],[1101,83],[1118,23],[1130,18],[2050,18],[2130,30],[2180,58],[2240,88],[2300,103],[2456,172]];
    const R=[[900,1010],[942,1056],[974,1062],[999,1073],[1013,1081],[1023,1083],[1041,1077],[1045,1070],[1064,1068],[1079,1060],[1099,1052],[1124,1054],[1140,1042],[1166,1039],[1183,1051],[1202,1066],[1214,1085],[1238,1083],[1258,1077],[1282,1078],[1296,1082],[1314,1075],[1341,1067],[1358,1076],[1371,1079],[1397,1104],[1421,1126],[1470,1117],[1510,1114],[1550,1110],[1580,1113],[1604,1133],[1645,1182],[1670,1212],[1700,1249],[1800,1212],[1870,1200],[1960,1183],[2020,1173],[2075,1178],[2180,1120],[2290,1015],[2380,959],[2456,833]];
    function line(rows,y) {
      let i=1;while(i<rows.length-1&&y>rows[i][0])++i;
      const [y0,x0]=rows[i-1],[y1,x1]=rows[i];return x0+(x1-x0)*(y-y0)/(y1-y0);
    }
    const spans=new Uint8Array(2414*4);
    let left=417,right=829;
    for(let j=0;j<2414;j++) {
      const y=42+j,base=j*1248*4;
      if(y<302){
        let lo=1284,hi=0;
        for(let x=364;x<892;x++){
          const k=base+(x-18)*4;
          if(data[k+2]>150 && data[k+1]>126){lo=Math.min(lo,x);hi=Math.max(hi,x);}
        }
        left=hi?lo:696;right=hi?hi:696;
        spans.set([left>>8,left&255,right>>8,right&255],j*4);
        for(let i=0;i<1248;++i)data[base+i*4+3]=0;
        continue;
      }
      function find(direction){
        let bad=0;
        for(let x=600;x>=20&&x<=1263;x+=direction){
          const k=base+(x-18)*4;
          const isSea=data[k+2]>(y<460?153:y<760?130:117)&&data[k+1]>(y<540?110:88);
          bad=isSea?0:bad+1;
          if(bad>=4)return x-direction*4;
        }
        return direction<0?18:1265;
      }
      left=y<909?find(-1):line(L,y);right=y<1008?find(1):line(R,y);
      const a=left|0,b=right|0;
      spans.set([a>>8,a&255,b>>8,b&255],j*4);
      for(let x=18;x<1266;++x){
        const k=base+(x-18)*4;
        data[k+3]=Math.max(0,Math.min(255,(Math.min(x-left,right-x,y-301)-1)*3.5));
      }
    }
    return {image:new Uint8Array(data.buffer),spans};
  }
  const VERT = `#version 300 es
    out vec2 uv;
    void main() {
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=vec2(p.x,1.-p.y); gl_Position=vec4(2.*p-1.,0.,1.);
    }`;
  // A periodic patch of deep-water waves evaluated once per frame. Each
  // mode travels at sqrt(g/k), with the capillary correction at short scales.
  const SPECTRUM=`#version 300 es
    precision highp float;
    in vec2 uv;
    out vec4 outPixel;
    uniform vec4 phases[42];
    void main(){
      vec2 p=gl_FragCoord.xy/416.;
      vec4 sea=vec4(0.);
      for(int j=0;j<42;j++) {
        vec4 m=phases[j];float q=dot(p,m.xy)+m.w;
        float k=length(m.xy);float h=sin(q)*m.z;
        sea.xy+=m.xy/k*(cos(q)*m.z);
        sea.z+=h*31./k; sea.w+=h*k/53.;
      }
      outPixel=clamp(.5+.32*sea,0.,1.);
    }`;
  function spectrum(){
    let state=742938;
    function random(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;}
    const modes=[],T=Math.PI*2;
    for(let i=0;i<42;++i) {
      const a=(random()-.5)*(i%3===1?2.85:1.75)+(i%8===4?Math.PI:.11);
      const n=2.3+random()**1.39*15.65;
      const u=T*Math.round(n*Math.sin(a)),v=T*Math.round(n*Math.cos(a));
      const k=Math.hypot(u,v)/11.8, speed=Math.sqrt(9.81*k+.000074*k*k*k);
      const strength=(.088+.077*random())*Math.pow(Math.max(.6,k/4.6),-.23);
      const initial=random()*T,omega=speed*(.30+.018*random());
      // The nearest positive harmonic closes the film at 20 seconds. All
      // modes continue to travel through the boundary in the same direction.
      modes.push([u,v,strength,initial,Math.max(1,Math.round(20*omega/T))*T/20]);
    }
    return modes;
  }
  const STILL=`#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D plate, sections;
    out vec4 outPixel;
    const vec2 upright=vec2(1248.,2414.);
    vec3 samplePhoto(vec2 p,float level){
      return textureLod(plate,(p-vec2(18.,42.))/upright,level).rgb;
    }
    vec2 contourAt(int y){
      vec4 raw=texelFetch(sections,ivec2(0,clamp(y,0,2413)),0)*255.;
      return vec2(dot(raw.rg,vec2(256.,1.)),dot(raw.ba,vec2(256.,1.)));
    }
    vec2 edges(float y){
      float t=y-42.5;
      return mix(contourAt(int(floor(t))),contourAt(int(floor(t))+1),fract(t));
    }
    vec3 hash(vec2 q){
      vec3 p=fract(q.xyx*vec3(.1031,.103,.0973));p+=dot(p,p.yxz+33.33);
      return fract((p.xxy+p.yxx)*p.zyx);
    }
    float noise(vec2 p){
      vec2 i=floor(p),s=fract(p);s=s*s*(3.-2.*s);
      return mix(mix(hash(i).x,hash(i+vec2(1.,0.)).x,s.x),mix(hash(i+vec2(0.,1.)).x,hash(i+1.).x,s.x),s.y);
    }
    mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
    float fbm(vec2 p){
      float x=noise(p)*.52;
      p=rot(.57)*p*2.19+7.51;x+=noise(p)*.244;
      p=rot(.64)*p*2.09+9.43;x+=noise(p)*.126;
      p=rot(.77)*p*2.11+6.58;x+=noise(p)*.067;
      p=rot(.61)*p*2.21+4.31;x+=noise(p)*.032;
      p=rot(.63)*p*2.19+7.11;x+=noise(p)*.018;
      return x;
    }
    // Each material rectangle lies within a shaded face or the rim of a
    // natural ledge. No texture sample includes a display overlay.
    vec4 block(int j){
      if(j==0)return vec4(91.,983.,54.,81.);
      if(j==1)return vec4(86.,897.,44.,79.);
      if(j==2)return vec4(1149.,1184.,61.,138.);
      if(j==3)return vec4(1185.,1367.,49.,109.);
      if(j==4)return vec4(1194.,1473.,40.,87.);
      if(j==5)return vec4(1222.,2003.,30.,114.);
      if(j==6)return vec4(61.,2357.,31.,86.);
      return vec4(1170.,2246.,64.,99.);
    }
    // Overlap independent stone samples in their own tangent directions.
    // Extract luminance detail before lighting each plane in the new space.
    vec2 geology(vec2 q,float band){
      vec2 cell=floor(q);vec2 acc=vec2(0.);float norm=0.;
      for(int j=0;j<4;j++){
        vec2 id=cell+vec2(float(j&1),float(j>>1));
        vec3 r=hash(id+band*12.16+21.82),s=hash(id-93.28);
        int which=int(r.z*7.999);
        if(band>1.5)which=int(r.z*5.);
        vec4 box=block(which);vec2 loc=rot((r.x-.5)*1.11)*(q-id);
        float weight=max(0.,1.-dot(loc,loc));weight*=weight;weight*=weight;
        if(weight<.00001)continue;
        vec2 pos=box.xy+box.zw*(.83*loc+.27*(s.xy-.5));
        vec3 l=samplePhoto(pos,0.);
        vec3 a=samplePhoto(pos,2.);
        vec3 b=samplePhoto(pos,3.4);
        float y=dot(l,vec3(.25,.58,.17)),m=dot(a,vec3(.25,.58,.17)),longm=dot(b,vec3(.25,.58,.17));
        float relief=clamp((y-longm)/max(.028,longm),-.81,1.31);
        float high=clamp((y-m)/max(.035,m),-.74,.92);
        weight*=.86+.28*s.z;
        acc+=vec2(relief,high)*weight;norm+=weight;
      }
      return acc/max(.0001,norm);
    }
    vec3 darkStone(vec2 p,float side,float outside,float age){
      vec2 eye=vec2(p.x+side*.00016*(p.y-1300.)*(p.y-1300.),p.y);
      vec2 a=rot(.29*side)*eye;
      float base=fbm(a/vec2(463.,753.));
      float core=fbm(rot(-.45)*eye/vec2(158.,397.));
      float ridges=fbm(rot(.12)*a/vec2(54.,131.));
      float chip=fbm(eye/vec2(21.,47.));
      float broken=312.*(base-.5)+165.*(core-.5)+55.*(ridges-.5)+16.*(chip-.5);
      float crag=outside-(side<0.?326.:213.)-.000214*(p.y-1550.)*(p.y-1220.)+broken;
      float fault=outside-(side<0.?931.:847.)+.27*side*(p.y-1120.)+1.26*broken;
      float basin=p.y-2230.+outside*.36+broken*.69;
      float depth=min(min(abs(crag),abs(fault)),abs(basin));
      vec2 lens=vec2(21.*(base-.5),18.*(core-.5));
      vec2 q=rot(.19*side)*(eye+lens);
      vec2 primary=geology(q/vec2(239.,428.)+4.18,0.);
      vec2 fine=geology(rot(-.55)*q/vec2(115.,196.)-16.31,1.);
      vec2 grit=geology(rot(.21)*q/vec2(73.,101.)+8.21,2.);
      float edge=exp(-depth/28.)*smoothstep(.22,.77,ridges*.68+chip*.32);
      float fall=exp(-max(0.,outside)/925.);
      float face=mix(.43,1.34,smoothstep(.13,.75,.57*core+.29*ridges+.14*chip));
      float tilt=clamp(1.+primary.x*1.06+.62*fine.x+.48*grit.y,.17,2.52);
      float occ=1.-.63*(1.-smoothstep(-10.,3.,crag))*exp(min(.0,crag)/133.);
      occ*=1.-.66*(1.-smoothstep(-7.,2.,fault))*exp(min(.0,fault)/188.);
      occ*=1.-.52*(1.-smoothstep(-8.,4.,basin))*exp(min(0.,basin)/81.);
      float blue=exp(-abs(p.y-1595.)/897.);
      vec3 ambient=mix(vec3(.037,.047,.054),vec3(.044,.080,.112),blue);
      vec3 rgb=ambient*(.31+.85*fall)*face*occ*tilt*(.72+.54*base);
      rgb+=vec3(.065,.108,.141)*edge*(.15+.82*fall)*(.81+.52*fine.x+.38*grit.y);
      rgb+=vec3(.0017,.0049,.0094);
      return rgb;
    }
    // Distant mid-tones and the broad shaft of light are low spatial
    // frequencies. Nearby facets are taken from three overlapping parcels
    // of the original sea, with unit pixel scale and independent origins.
    vec3 expanse(vec2 p,vec2 span,float wing,float margin,float side){
      float center=.5*(span.x+span.y),halfSpan=max(1.,.5*(span.y-span.x));
      float distance=abs(p.x-center);
      float row=clamp((p.y-301.)/1950.,0.,1.);
      float s=distance/(halfSpan+wing);
      float carry=side*(distance-wing*s);
      vec2 mid=vec2(center+carry,p.y);
      float pad=min(32.,halfSpan*.18);
      float lip=min(185.,.35*halfSpan);
      float bound=smoothstep(10.,lip,margin);
      float unit=wing/max(1.,halfSpan);
      vec2 close=vec2(p.x-side*wing,p.y);
      if(margin<7. || wing<3.)return samplePhoto(close,0.);
      if(p.y<302.)return samplePhoto(mid,0.);
      vec3 base=samplePhoto(mid,mix(.0,1.55,bound));
      vec3 wideTone=samplePhoto(mid,3.33);
      vec3 spec=max(vec3(0.),base-wideTone-.062);
      base-=spec*.88*bound;
      base+=clamp((base-wideTone)*.105,vec3(-.012),vec3(.014))*bound;
      vec3 high=vec3(0.);float mass=0.;
      for(int i=0;i<3;i++){
        float f=float(i)*.5;
        float x=p.x-side*wing*f;
        float usable=min(x-span.x,span.y-x);
        float w=smoothstep(3.,pad+42.,usable);
        float diff=abs(f-s);
        w*=exp(-diff*diff*23.);
        if(w<.001)continue;
        float y=p.y+float(i==1)*smoothstep(340.,1050.,p.y)*sin(x*.0137+p.y*.0036)*13.;
        vec2 a=vec2(x,y);
        vec3 c=samplePhoto(a,0.),avg=samplePhoto(a,1.61);
        float level=mix(.5,1.,smoothstep(.052,.293,base.g));
        float nearLum=1.-smoothstep(.03,.22,abs(avg.g-base.g)+.43*abs(avg.b-base.b));
        w*=.14+.86*nearLum;
        level*=.48+.58*nearLum;
        // The glints are transported separately. Suppress their local
        // high-pass lobes to prevent dark duplicate rings at another point.
        vec3 broad=samplePhoto(a,3.34);
        float solar=max(c.r,avg.r)-broad.r;
        float reject=1.-smoothstep(.034,.089,solar);
        reject*=1.-smoothstep(.10,.21,max(abs(c.r-avg.r),abs(c.g-avg.g)));
        vec3 facet=clamp(c-avg,-vec3(.063),vec3(.087))*reject;
        high+=facet*w*level;mass+=w*w;
      }
      vec3 outWater=base+high/max(.088,sqrt(mass))*bound;
      // Reintroduce only the tiny, sun-facing facets recorded on the sea.
      // Their near-white cores must survive averaging in a desktop preview.
      vec3 hit=samplePhoto(mid,.08);
      float silver=smoothstep(.215,.62,hit.r)*smoothstep(.31,.70,hit.g);
      float specular=silver*clamp(hit.r-wideTone.r-.025,.0,.91);
      outWater+=vec3(1.,.996,.96)*specular*1.09*bound;
      return mix(samplePhoto(close,0.),outWater,smoothstep(9.,lip,margin));
    }
    void main(){
      vec2 st=gl_FragCoord.xy/vec2(4096.,2304.);
      vec2 p=vec2(642.,1211.)+(st-.5)*vec2(4426.66667,2490.);
      vec2 bank=edges(p.y);
      float mid=(bank.x+bank.y)*.5;
      float side=p.x<mid?-1.:1.;
      float spread=537.*smoothstep(202.,1164.,p.y)+46.*smoothstep(56.,341.,p.y)-165.*smoothstep(1680.,2455.,p.y);
      float wing=spread;
      if(p.y<42.){
        vec3 top=darkStone(p,side,abs(p.x-mid),.5);
        outPixel=vec4(top,0.);
        return;
      }
      float margin=min(p.x-bank.x+wing,bank.y+wing-p.x);
      vec2 src=vec2(p.x-side*wing,p.y);
      float safe=min(src.x-18.,1266.-src.x);
      if(p.y<120.)safe=min(src.x-364.,892.-src.x);
      float leftGap=(side<0.?1.:0.)*smoothstep(1088.,1178.,p.y)*(1.-smoothstep(1983.,2130.,p.y));
      float rightGap=(side>0.?1.:0.)*smoothstep(1570.,1715.,p.y)*(1.-smoothstep(1800.,2050.,p.y));
      float recess=leftGap*(19.+71.*sin(3.14159*clamp((p.y-1110.)/1000.,0.,1.)))+rightGap*38.;
      float dry=-margin;
      vec3 rgb;
      float alpha=0.;
      if(margin>0.){
        rgb=expanse(p,bank,wing,margin,side);
        if(p.y>301.)alpha=clamp((min(margin+recess,p.y-301.)-1.5)/67.,0.,1.);
      }else{
        float foothold=fbm(p/vec2(71.,149.))-.5;
        float room=margin+recess*(1.+.58*foothold);
        float good=smoothstep(0.,88.,safe);
        if(p.y<156.){
          float tip=min(src.x-364.,892.-src.x);
          good*=max(smoothstep(0.,53.,tip),smoothstep(120.,163.,p.y));
          good*=max(smoothstep(42.,81.,p.y),1.-smoothstep(0.,69.,-margin));
        }
        rgb=darkStone(p,side,max(0.,dry),foothold);
        vec3 wall=samplePhoto(src,0.);
        if(safe>=0.)rgb=mix(rgb,wall,good);
        if(room>-16.&&recess>1.){
          float f=clamp(.47+.28*sin(.00735*p.y+5.32)+.18*sin(.0193*p.x+.031*p.y)+.19*foothold,.0,1.);
          vec2 x=vec2(side<0.?22.+33.*f:1255.-21.*f,p.y+.32*margin+9.*sin(p.x*.047));
          vec3 pool=min(samplePhoto(x,1.31),vec3(.019,.045,.083))*vec3(.66,.74,.82);
          pool+=vec3(.002,.005,.008)*(.41+foothold);
          pool=mix(pool,wall,.88*smoothstep(-15.,3.,margin)*step(.0,safe));
          float fade=smoothstep(-18.,9.,room);
          rgb=mix(rgb,pool,fade);
          alpha=max(0.,clamp((room-3.)/67.,0.,1.));
        }
      }
      if((leftGap>0.||rightGap>0.)&&margin<182.){
        float base=leftGap+.69*rightGap;
        float line=fbm(rot(.39)*p/vec2(117.,189.));
        float small=fbm(p/vec2(18.,26.));
        float cut=base*(73.+155.*(line-.5)+28.*(small-.5)+23.*sin(p.y*.013));
        float ledge=margin-cut;
        float shown=smoothstep(.001,.186,base)*(1.-smoothstep(-1.8,2.1,ledge));
        float relief=exp(-abs(ledge)/31.);
        if(shown>.001){
          vec3 newFace=darkStone(p,side,abs(ledge),.5);
          float a=geology(rot(.17)*p/vec2(70.,164.)+32.71,1.).x;
          float rib=clamp(.38+1.12*a+1.15*(line-.5)+.7*(small-.5),.05,1.);
          newFace+=vec3(.045,.093,.125)*relief*rib;
          rgb=mix(rgb,newFace,shown);
          alpha*=1.-shown;
        }
        alpha*=mix(1.,smoothstep(.0,35.,ledge),base);
      }
      outPixel=vec4(rgb,alpha);
    }`;
  const FRAG = `#version 300 es
    precision highp float;
    in vec2 uv;
    out vec4 outPixel;
    uniform vec2 size,look;
    uniform float t,wind;
    uniform vec3 tap[5];
    uniform sampler2D panorama,swell;
    const vec2 dim=vec2(4426.66667,2490.);
    const float horizon=335./2490.;
    vec2 viewport(vec2 xy){
      float ar=size.x/size.y;
      return .5+(xy-.5)*min(vec2(1.),vec2(ar/(16./9.),(16./9.)/ar));
    }
    vec3 layer(vec2 p,float lod){
      return textureLod(panorama,p,max(0.,lod)).rgb;
    }
    vec4 packet(vec2 p,float lod){return 2.*textureLod(swell,p,max(0.,lod))-1.;}
    float luminance(vec3 c){return dot(c,vec3(.23,.61,.16));}
    float sensor(vec2 p){
      vec3 f=fract(p.xyx*vec3(.1031,.1030,.0973));
      f+=dot(f,f.yxz+33.33);return fract((f.x+f.y)*f.z)-.5;
    }
    vec3 water(vec2 xy,vec4 bg){
      float d=max(0.,(xy.y-horizon)/(1.-horizon));
      float move=smoothstep(.015,.73,bg.a);
      float k=clamp(.5+.5*wind,.22,1.55);
      float loop=t*.05;
      float ph=6.28318530718*loop;
      vec2 q=vec2((xy.x-.5)*5.2/(.41+d),log(.157+d)*1.29);
      q.x+=.074*sin(q.y*1.8)+.12*q.y;
      float mip=max(0.,log2(2304./size.y)-.27);
      float ld=max(.0,log2(1.5/(d+.25))-.94);
      const mat2 R=mat2(.88195,.47134,-.47134,.88195);
      vec4 A=packet(q,ld);
      vec4 B=packet(R*q*1.91+.16+.018*A.xy,ld+.18);
      vec4 C=packet(transpose(R)*q*3.77+.013*B.yz+vec2(.45,loop),ld+.57);
      vec4 D=packet(q*7.81+.011*C.zx+vec2(-loop,.42),ld+1.37);
      vec2 off=A.xz*vec2(7.9,8.3)+B.yz*vec2(4.53,3.96)+C.xz*vec2(2.1,1.46)+D.zw*vec2(.91,.60);
      off*=k*vec2(.13+1.31*d,.045+1.02*d);
      off+=look*vec2(3.1,1.72)*d;
      off+=vec2(sin(3.*ph+q.y*2.),cos(4.*ph+q.x*1.52))*vec2(2.,1.55)*d;
      float splash=0.;
      for(int i=0;i<5;i++){
        vec3 r=tap[i];if(r.z<0.||r.z>3.8)continue;
        vec2 center=viewport(r.xy);
        if(center.y<horizon||textureLod(panorama,center,0.).a<.15)continue;
        float h=max(.001,center.y-horizon);
        vec2 delta=(xy-center)*dim/vec2(.47+.91*h,.13+.72*h);
        float radius=length(delta);
        float c=radius-r.z*182.;
        float envelope=exp(-c*c/(785.+r.z*1340.)-r.z*1.19);
        float impulse=sin(c*.216+.42*B.x+.53*A.x)*envelope*smoothstep(.0,.075,r.z)*(1.-smoothstep(2.85,3.8,r.z));
        off+=impulse*delta/max(1.,radius)*vec2(11.1,8.12);
        splash+=impulse;
      }
      vec2 p=xy+off*move/dim;
      vec3 surface=layer(p,mip);
      vec3 bed=layer(p,3.29);
      vec3 shadow=layer(xy+.37*off*move/dim,3.52);
      vec3 micro=surface-layer(p,max(1.75,mip+.25));
      vec3 tiltColor=vec3(.42,.69,.89);
      float tilt=(A.y*.051+B.z*.031+C.x*.018+D.w*.012)*k;
      float glow=smoothstep(.17,.53,bed.g-bed.r*.64)*smoothstep(.44,.69,xy.y);
      float open=smoothstep(.015,.32,bed.b);
      float sheet=clamp(luminance(micro)*1.11,-.05,.29);
      vec3 outSea=surface+(shadow-bed)*(.15+.33*glow);
      outSea+=vec3(.011,.035,.051)*glow*(.59+.26*A.y+.25*B.x);
      outSea+=tiltColor*(tilt*(.14+.77*d)+.078*splash)*open;
      outSea+=micro*clamp(.14+.56*A.y+.34*C.w,-.41,.66);
      outSea+=vec3(.015,.067,.076)*glow*(B.z*.42+A.z*.41-.05+sheet*.4)*move;
      outSea+=vec3(.65,.80,.92)*max(0.,sheet)*(.22*B.x+.20*A.z+.13*D.x);
      return mix(bg.rgb,outSea,move);
    }
    void main(){
      vec2 xy=viewport(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size);
      vec4 base=textureLod(panorama,xy,max(.0,log2(2304./size.y)-.29));
      vec3 rgb=base.rgb;
      if(base.a>.004&&xy.y>horizon)rgb=water(xy,base);
      rgb+=sensor(gl_FragCoord.xy)*mix(.005,.002,smoothstep(.04,.68,rgb.g));
      outPixel=vec4(floor(clamp(rgb,0.,1.)*255.+.5)/255.,1.);
    }`;
  function open(canvas) {
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL 2 required for grotto.');
    gl.disable(gl.DITHER);
    const textures=[];
    function link(fragment) {
    const program = gl.createProgram();
    for(const [kind,source] of [[gl.VERTEX_SHADER,VERT],[gl.FRAGMENT_SHADER,fragment]]) {
      const obj=gl.createShader(kind);gl.shaderSource(obj,source);gl.compileShader(obj);
      if(!gl.getShaderParameter(obj,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(obj));
      gl.attachShader(program,obj);gl.deleteShader(obj);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    return program;
    }
    const program=link(FRAG),seaProgram=link(SPECTRUM),modes=spectrum();
    const N=416,coeff=new Float32Array(42*4);
    const phaseLoc=gl.getUniformLocation(seaProgram,'phases[0]');
    gl.useProgram(program);
    const loc=id=>gl.getUniformLocation(program,id);
    function upload(name,target,wrap,write) {
      const slot=textures.length, o=gl.createTexture();textures.push({o,target});
      gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(target,o);
      gl.texParameteri(target,gl.TEXTURE_WRAP_S,wrap);gl.texParameteri(target,gl.TEXTURE_WRAP_T,wrap);
      if(target===gl.TEXTURE_3D)gl.texParameteri(target,gl.TEXTURE_WRAP_R,wrap);
      gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      write(target);gl.generateMipmap(target);gl.uniform1i(loc(name),slot);
    }
    const W=4096,H=2304;
    const panoramaBytes=(function readPanorama(bitmap) {
  if(!bitmap || (bitmap.naturalWidth||bitmap.width)!==4096 || (bitmap.naturalHeight||bitmap.height)!==3072)return null;
  const canvas=document.createElement('canvas');
  canvas.width=4096;canvas.height=3072;
  try {
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    const bytes=ctx.getImageData(0,0,4096,3072).data;
    const count=4096*2304*4;
    for(let a=3,m=count;a<count;a+=12,m+=4) {
      bytes[a]=bytes[m];bytes[a+4]=bytes[m+1];bytes[a+8]=bytes[m+2];
    }
    return new Uint8Array(bytes.buffer,bytes.byteOffset,count);
  } catch(e) {return null;}
  finally {canvas.width=canvas.height=1;}
})(window.TideAssets.grottoMap);
    if(panoramaBytes){
      const token=gl.createTexture();textures.push({o:token,target:gl.TEXTURE_2D});
      upload('swell',gl.TEXTURE_2D,gl.REPEAT,g=>gl.texImage2D(g,0,gl.RGBA8,N,N,0,gl.RGBA,gl.UNSIGNED_BYTE,null));
      upload('panorama',gl.TEXTURE_2D,gl.CLAMP_TO_EDGE,g=>gl.texImage2D(g,0,gl.RGBA8,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,panoramaBytes));
    }else{
    const {image:source,spans}=interior(window.TideAssets.grotto);
    upload('plate',gl.TEXTURE_2D,gl.CLAMP_TO_EDGE,g=>gl.texImage2D(g,0,gl.RGBA8,1248,2414,0,gl.RGBA,gl.UNSIGNED_BYTE,source));
    upload('swell',gl.TEXTURE_2D,gl.REPEAT,g=>gl.texImage2D(g,0,gl.RGBA8,N,N,0,gl.RGBA,gl.UNSIGNED_BYTE,null));
    
    upload('panorama',gl.TEXTURE_2D,gl.CLAMP_TO_EDGE,g=>gl.texImage2D(g,0,gl.RGBA8,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null));
    const edgeMap=gl.createTexture();gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,edgeMap);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,2414,0,gl.RGBA,gl.UNSIGNED_BYTE,spans);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    const still=link(STILL),fbo=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[2].o,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Panorama texture incomplete.');
    gl.useProgram(still);
    gl.uniform1i(gl.getUniformLocation(still,'plate'),0);
    gl.uniform1i(gl.getUniformLocation(still,'sections'),3);
    gl.viewport(0,0,W,H);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,textures[2].o);gl.generateMipmap(gl.TEXTURE_2D);
    gl.deleteTexture(edgeMap);gl.deleteFramebuffer(fbo);gl.deleteProgram(still);
    gl.useProgram(program);
    }
    const target=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[1].o,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Grotto wave texture incomplete.');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const uni={size:loc('size'),t:loc('t'),look:loc('look'),wind:loc('wind'),tap:loc('tap[0]')};
    const rings=new Float32Array(15); let closed=false;
    return {
      render({t=0,dt=0,x=0,y=0,wind=1,depth=1,taps=[]}={}) {
        if(closed)return;
        t=((t%20)+20)%20;
        gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
        gl.disable(gl.SCISSOR_TEST);
        for(let k=0;k<42;++k) {
          const m=modes[k];coeff[k*4]=m[0];coeff[k*4+1]=m[1];coeff[k*4+2]=m[2];
          coeff[k*4+3]=m[3]+(m[4]*t)%(Math.PI*2);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,target);gl.viewport(0,0,N,N);gl.useProgram(seaProgram);
        gl.uniform4fv(phaseLoc,coeff);gl.drawArrays(gl.TRIANGLES,0,3);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,textures[1].o);gl.generateMipmap(gl.TEXTURE_2D);
        gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);
        for(let k=0;k<textures.length;k++){const {target,o}=textures[k];gl.activeTexture(gl.TEXTURE0+k);gl.bindTexture(target,o);}
        gl.uniform2f(uni.size,canvas.width,canvas.height);gl.uniform2f(uni.look,x*depth,y*depth);
        gl.uniform1f(uni.t,t);gl.uniform1f(uni.wind,wind);
        for(let i=0;i<5;i++){const hit=taps[i];rings[i*3]=hit?hit.x:0;rings[i*3+1]=hit?hit.y:0;rings[i*3+2]=hit?hit.age:-1;}
        gl.uniform3fv(uni.tap,rings);gl.drawArrays(gl.TRIANGLES,0,3);
      },
      dispose() {if(closed)return;closed=true;for(const {o} of textures)gl.deleteTexture(o);gl.deleteProgram(program);gl.deleteProgram(seaProgram);gl.deleteFramebuffer(target);}
    };
  }
  scenes.grotto=open;
})();

;/* Moonlit cherry | Reframed from the supplied still.
   bloomPlate holds the underpaint and the original foreground on two
   transparent shelves. The two shelves share the source's pixel coordinates.
   No interface pixels are used in the crop or the branch textures. */
;(()=>{
'use strict'
const scenes=window.TideCloseScenes=window.TideCloseScenes||{}
scenes.bloom=canvas=>{
  const src=window.TideAssets.bloom, matte=window.TideAssets.bloomPlate
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true})
  if(!gl||!src||!matte) throw Error('Moonlit cherry requires WebGL2, bloom and bloomPlate')
  const {sin,cos,PI,atan2,hypot,exp,min,max}=Math
  const clamp=(x,a=0,b=1)=>min(b,max(a,x))
  const turn=-93.1*PI/180, C=cos(turn),S=sin(turn), px=595,py=1159
  const W=1128,H=2048,X=78,Y=122,shelf=724,tall=1280
  let ended=false
  const buffers=[],textures=[],arrays=[]
  const scratch=document.createElement('canvas')
  scratch.width=W;scratch.height=H
  const film=scratch.getContext('2d',{alpha:true})
  function upload(){
    const tex=gl.createTexture()
    textures.push(tex)
    gl.bindTexture(gl.TEXTURE_2D,tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,scratch)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.generateMipmap(gl.TEXTURE_2D)
    return tex
  }
  film.drawImage(src,X,Y,W,H,0,0,W,H)
  film.drawImage(matte,0,0,W,tall,0,shelf-Y,W,tall)
  const bg=upload()
  film.clearRect(0,0,W,H)
  film.drawImage(matte,W,0,W,tall,0,shelf-Y,W,tall)
  const branch=upload()
  scratch.width=scratch.height=1
  const vert=`#version 300 es
  precision highp float;
  layout(location=0) in vec2 rest;
  uniform vec4 view;
  uniform vec4 frame;
  uniform vec4 bend;
  uniform vec4 crown;
  uniform vec4 leaf;
  uniform vec2 camera;
  uniform highp int layer;
  out vec2 uv;
  out vec2 location;
  out vec2 screen;
  out float lightShift;
  vec2 hinge(vec2 p,vec2 origin,float a){
    vec2 r=p-origin;
    float s=sin(a),c=cos(a)-1.;
    return vec2(c*r.x-s*r.y,s*r.x+c*r.y);
  }
  void main(){
    vec2 p=rest;
    // Each flowering spur shares its parent hinge, then bends about its
    // own point of attachment. Stiff wood at the fork stays at rest.
    float push=0.;
    if(layer==1){
      float spur=(1.-smoothstep(1188.,1360.,p.y))*(1.-smoothstep(990.,1115.,p.x));
      float lower=smoothstep(1268.,1404.,p.y)*(1.-smoothstep(816.,1020.,p.x));
      float a=spur*(1.-smoothstep(773.,1031.,p.x*.58+p.y*.42-36.));
      float b=lower*(1.-smoothstep(517.,813.,p.x));
      float twigA=spur*(1.-smoothstep(968.,1207.,p.y));
      float twigB=spur*(1.-smoothstep(528.,718.,p.x))*smoothstep(936.,1105.,p.y);
      float twigC=lower*(1.-smoothstep(307.,521.,p.x));
      float twigD=lower*(1.-smoothstep(1460.,1630.,p.y));
      float twigE=spur*smoothstep(800.,928.,p.x)*(1.-smoothstep(907.,1022.,p.y));
      float twigF=lower*smoothstep(1585.,1790.,p.y)*(1.-smoothstep(469.,671.,p.x));
      // Active stems follow a damped torsional response with distal lag.
      vec2 motion=hinge(p,vec2(994.,1258.),bend.x)*a
                 +hinge(p,vec2(776.,1719.),bend.y)*b
                 +hinge(p,vec2(746.,1026.),bend.z)*twigA
                 +hinge(p,vec2(605.,1118.),bend.w)*twigB
                 +hinge(p,vec2(451.,1580.),crown.x)*twigC
                 +hinge(p,vec2(526.,1633.),crown.y)*twigD
                 +hinge(p,vec2(896.,951.),crown.z)*twigE
                 +hinge(p,vec2(344.,1664.),crown.w)*twigF;
      motion+=vec2(leaf.x*b+leaf.y*a,leaf.z*b+leaf.w*a);
      // Where lateral spurs pass behind the large limbs, the depth and
      // mechanical transfer must both return to that of the supporting wood.
      float heel=1.-smoothstep(1748.,1912.,p.y);

      float freedom=heel*max(max(a,b),.55*max(twigA,twigE));
      p+=motion*heel;
      push=(bend.x*.32+bend.z*.46)*a+(bend.y*.36+crown.y*.38)*b+twigC*crown.x*.39+twigB*bend.w*.25;
      p+=camera*(-.28+freedom*(.89+.09*a+.19*b));
    }else p-=camera*.28;
    vec2 d=p-view.xy;
    vec2 pos=vec2(frame.x*d.x-frame.y*d.y,frame.y*d.x+frame.x*d.y);
    screen=pos/view.zw;
    gl_Position=vec4(2.*screen.x,-2.*screen.y,0.,1.);
    uv=(rest-vec2(78.,122.))/vec2(1128.,2048.);
    location=rest;
    lightShift=push;
  }`
  const frag=`#version 300 es
  precision highp float;
  in vec2 uv;
  in vec2 screen;
  in vec2 location;
  in float lightShift;
  uniform sampler2D source;
  uniform highp int layer;
  out vec4 color;
  float grain(vec2 p){
    vec3 p3=fract(vec3(p.xyx)*vec3(.1071,.1037,.0973));
    p3+=dot(p3,p3.yzx+33.33);
    return fract((p3.x+p3.y)*p3.z)-.5;
  }
  void main(){
    float center=dot(screen*vec2(.92,1.12),screen*vec2(.92,1.12));
    float falloff=1.-.29*smoothstep(.068,.62,center);
    if(layer==0){
      // Preserve the fine branch silhouettes. Only the architecture well
      // behind the hanging flowers is allowed to fall outside the focus plane.
      float nearBuilding=smoothstep(1320.,1970.,location.y);
      float level=.42+nearBuilding*1.94+.14*center;
      vec3 col=textureLod(source,uv,level).rgb;
      vec3 tone=vec3(dot(col,vec3(.65,.075,.023)),
                     dot(col,vec3(.024,.716,.044)),
                     dot(col,vec3(.039,.131,.683)));
      float deep=1.-smoothstep(.015,.46,tone.b);
      tone+=vec3(.009,.016,.029)*deep;
      tone*=mix(1.02,.73,nearBuilding);
      tone*=falloff*(.96+.075*smoothstep(-.17,.29,-screen.y));
      tone+=grain(gl_FragCoord.xy)*.005;
      color=vec4(tone,1.);
    }else{
      float upper=1.-smoothstep(1030.,1360.,location.y);
      float away=smoothstep(573.,865.,location.x);
      float edge=1.-smoothstep(142.,317.,location.x);
      float blur=.035+.34*upper+.48*away+.40*edge;
      vec4 img=textureLod(source,uv,blur);
      if(img.a<.001)discard;
      float oblique=smoothstep(1375.,1780.,location.y);
      float grazing=.59*(1.-smoothstep(165.,389.,location.x))+.34*away;
      float gain=1.+lightShift*1.13-.097*grazing-.021*upper+.008*oblique;
      img.rgb*=gain*mix(1.,falloff,.73);
      img.rgb+=grain(gl_FragCoord.xy)*.011*img.a;
      color=img;
    }
  }`
  function shader(kind,code){
    const s=gl.createShader(kind)
    gl.shaderSource(s,code);gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    return s
  }
  const program=gl.createProgram(),a=shader(gl.VERTEX_SHADER,vert),b=shader(gl.FRAGMENT_SHADER,frag)
  gl.attachShader(program,a);gl.attachShader(program,b);gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.deleteShader(a);gl.deleteShader(b);gl.useProgram(program)
  const u={}
  for(const key of ['view','frame','camera','layer','source','bend','crown','leaf'])u[key]=gl.getUniformLocation(program,key)
  function mesh(x,y,w,h,nx,ny){
    const v=[],idx=[]
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      v.push(x+w*i/nx,y+h*j/ny)
      if(j<ny&&i<nx){
        const q=j*(nx+1)+i,r=q+nx+1
        idx.push(q,q+1,r,r,q+1,r+1)
      }
    }
    const vao=gl.createVertexArray()
    gl.bindVertexArray(vao);arrays.push(vao)
    const vs=gl.createBuffer(),is=gl.createBuffer()
    buffers.push(vs,is)
    gl.bindBuffer(gl.ARRAY_BUFFER,vs);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(v),gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,8,0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,is);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW)
    return {vao,count:idx.length}
  }
  const plane=mesh(X,Y,W,H,1,1),sprays=mesh(X,shelf,W,tall,141,160)
  gl.uniform1i(u.source,0);gl.uniform4f(u.frame,C,S,0,0)
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE)
  gl.clearColor(.012,.022,.051,1)
  // Frequency-domain steady state for a damped branch, evaluated at integer
  // harmonics of 1/20 Hz. There is no temporal interpolation at the seam.
  const spectrum=[[1,.26,2.38],[2,.31,-1.32],[3,.49,1.01],[5,.34,-.39],[7,.20,.24],[11,.091,2.45],[14,.053,-.71],[19,.023,1.12]]
  const makeBeam=(strength,delay,omega,damp,side)=>{
    const coeff=spectrum.map(([k,gain,phase])=>{
      const w=k*PI/10,q=w/omega
      const a=1-q*q,b=2*damp*q
      const A=gain*strength/hypot(a,b)
      return [k,A,phase-atan2(b,a)-w*delay+side*(.17+.10*k)]
    })
    return (phase,wind)=>{
      let angle=0
      for(const [k,a,p] of coeff)angle+=sin(k*phase+p)*a
      return angle*wind
    }
  }
  const beams=[
   [.013,.27,3.6,.53,.08],[.0105,.60,3.1,.54,1.38],[.012,.39,5.6,.46,.55],
   [.016,.48,6.3,.46,1.06],[.010,.68,4.5,.48,1.66],[.013,.77,5.5,.51,1.85],
   [.017,.55,6.8,.45,.35],[.0098,.79,5.6,.47,1.18],
   [1.72,.75,3.9,.59,-1.4],[1.64,.56,4.2,.57,-1.7],
   [.97,.91,4.3,.57,2.8],[1.11,.76,4.2,.56,1.96]
  ].map(p=>makeBeam(...p))
  function render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
    if(ended||!canvas.width||!canvas.height)return
    const w=canvas.width,h=canvas.height
    const res=max(w/1624,h/913.5),vw=w/res,vh=h/res
    const phase=(((+t||0)%20+20)%20)*PI/10
    const force=clamp(Number.isFinite(wind)?wind:1,0,1.85)
    const d=clamp(Number.isFinite(depth)?depth:1,0,1.85)
    const dx=clamp(+x||0,-1,1)*8.7*d,dy=clamp(+y||0,-1,1)*6.4*d
    const pose=beams.map(fn=>fn(phase,force))
    const frameX=px,frameY=py+clamp((1624-vw)*.18,0,300)
    if(taps)for(let j=max(0,taps.length-4);j<taps.length;j++){
      const it=taps[j]
      if(!it||it.age<0||it.age>3||!Number.isFinite(it.age))continue
      const qx=(it.x-.5)*vw,qy=(it.y-.5)*vh
      const ax=frameX+C*qx+S*qy,ay=frameY-S*qx+C*qy
      for(let k=0;k<2;k++){
        const r=hypot(ax-(k?394:682),ay-(k?1580:1023))
        const dt=it.age-.00055*r
        if(dt<0)continue
        const response=Math.sin(8.8*dt)*exp(-2.12*dt-r*r/115000)
        pose[k]+=.018*response
        pose[k?4:3]+=.017*response
      }
    }
    gl.viewport(0,0,w,h)
    gl.useProgram(program)
    gl.uniform4f(u.view,frameX,frameY,vw,vh)
    gl.uniform2f(u.camera,C*dx+S*dy,-S*dx+C*dy)
    gl.uniform4fv(u.bend,pose.slice(0,4));gl.uniform4fv(u.crown,pose.slice(4,8));gl.uniform4fv(u.leaf,pose.slice(8,12))
    gl.activeTexture(gl.TEXTURE0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(plane.vao);gl.uniform1i(u.layer,0)
    gl.bindTexture(gl.TEXTURE_2D,bg);gl.drawElements(gl.TRIANGLES,plane.count,gl.UNSIGNED_SHORT,0)
    gl.enable(gl.BLEND)
    gl.bindVertexArray(sprays.vao);gl.uniform1i(u.layer,1)
    gl.bindTexture(gl.TEXTURE_2D,branch);gl.drawElements(gl.TRIANGLES,sprays.count,gl.UNSIGNED_SHORT,0)
    gl.bindVertexArray(null)
  }
  return{render,dispose(){
    if(ended)return
    ended=true
    for(const vao of arrays)gl.deleteVertexArray(vao)
    for(const b of buffers)gl.deleteBuffer(b)
    for(const tex of textures)gl.deleteTexture(tex)
    gl.deleteProgram(program)
  }}
}
})()



;
/* The emerald pool. Landscape reflection study based on the supplied rain-pool photo. */
;(() => {
  'use strict';
  const scenes=window.TideCloseScenes=window.TideCloseScenes||{};
  const quad=`#version 300 es
  precision highp float;
  out vec2 uv;
  void main(){
     vec2 q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
     uv=vec2(q.x,1.-q.y);gl_Position=vec4(q*2.-1.,0.,1.);
  }`;
  const canopy=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  in vec2 uv;
  uniform sampler2D trees;
  out vec4 frag;
  const vec3 luma=vec3(.2126,.7152,.0722);
  float light(vec3 c){return dot(c,luma);}
  float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  vec3 raw(vec2 p,float lod){
    vec2 xy=(p-vec2(80,120))/vec2(1120.,1920.);
    xy=1.-abs(mod(xy,2.)-1.);
    return textureLod(trees,xy,lod).rgb;
  }
  float bell(vec2 p, vec2 c, vec2 s){
    vec2 q=(p-c)/s;return exp(-dot(q,q));
  }
  void main(){
    // Keep small-angle reflection overscan on all sides. Work in original photograph pixels.
    vec2 uv0=vec2(uv.x,1.-uv.y)*1.30-.15;
    vec2 p=vec2(103.,343.)+uv0*vec2(1074.,940.);

    float near=clamp(uv0.y,0.,1.);
    // Separate large photographed wavefronts from irregular leaves and open sky.
    float clear=0.;
    clear=max(clear,bell(p,vec2(731.,392.),vec2(107.,56.)));
    clear=max(clear,bell(p,vec2(1007.,472.),vec2(117.,65.)));
    clear=max(clear,bell(p,vec2(182.,480.),vec2(117.,62.)));
    clear=max(clear,bell(p,vec2(492.,775.),vec2(170.,105.)));
    clear=max(clear,bell(p,vec2(513.,896.),vec2(88.,57.)));
    clear=max(clear,bell(p,vec2(775.,742.),vec2(113.,78.)));
    clear=max(clear,bell(p,vec2(948.,843.),vec2(140.,90.)));
    clear=max(clear,bell(p,vec2(654.,1094.),vec2(229.,130.)));
    clear=max(clear,bell(p,vec2(871.,1095.),vec2(135.,91.)));
    clear=max(clear,bell(p,vec2(421.,1216.),vec2(97.,67.)));
    clear=max(clear,bell(p,vec2(40.,1032.),vec2(215.,153.)));
    clear=max(clear,bell(p,vec2(226.,580.),vec2(146.,94.)));
    clear=max(clear,bell(p,vec2(688.,568.),vec2(93.,54.)));
    clear=max(clear,bell(p,vec2(987.,642.),vec2(164.,96.)));
    clear=max(clear,bell(p,vec2(1156.,1124.),vec2(121.,140.)));
    float erase=smoothstep(.10,.52,clear);
    vec2 coarse=vec2(noise(p*vec2(.010,.015)+15.1),noise(p*vec2(.013,.009)-58.4))-.5;
    vec2 grain=vec2(noise(p*vec2(.047,.073)+18.1),noise(p*vec2(.057,.051)-5.3))-.5;
    vec2 q=p+(coarse*vec2(11.,18.)+grain*vec2(5.,8.))*(.46+erase*1.44);
    vec2 d=vec2(q.y*.76-q.x*.31+222.,q.x*.66+q.y*.43-205.);
    vec2 r=vec2(q.x*.695+q.y*.29+17.,q.y*.661+152.-q.x*.18);
    vec3 detail=raw(d,.15)-raw(d,2.8);
    vec3 detail2=raw(r,.48)-raw(r,3.04);
    vec3 lo=.5*raw(q,3.84)+.25*(raw(q+vec2(-8.,11.),3.85)+raw(q+vec2(8.,-11.),3.85));
    vec3 mid=raw(q,2.88);
    vec3 fine=raw(q+grain.yx*3.2,1.23);
    vec3 mean=mix(lo,mid,.64-.4*erase);
    // Remove the silver veil of the photographed fronts. Locally recover the darker
    // reflected colour on either side of them, preserving the bright sky opening.
    vec3 a=raw(q+vec2(11.,13.),2.60),b=raw(q+vec2(-13.,-12.),2.60);
    vec3 z=raw(q+vec2(-7.,13.),2.60),h=raw(q+vec2(14.,-7.),2.60);
    vec3 darker=mix(mix(a,b,smoothstep(-.19,.19,light(a)-light(b))),
                    mix(z,h,smoothstep(-.19,.19,light(z)-light(h))),.5);
    float opening=smoothstep(.01,.18,mean.b-mean.r)+smoothstep(.58,.85,light(mean));
    mean=mix(mean,darker,erase*.74*(1.-clamp(opening,0.,1.)));
    mean-=vec3(.012,.009,.044)*erase*(1.-clamp(opening,0.,1.));
    
    vec3 orig=raw(q,.05);
    float blue=smoothstep(.024,.14,mean.b-mean.r);
    float green=smoothstep(.0,.135,mean.g-mean.b);
    float lumin=light(mean);
    float signedDetail=light(detail)*.255+light(detail2)*.251;
    // Restore finer leaf reflections from a rippled part of this same photograph.
    vec2 leafUV=vec2(.904*q.x+.064*q.y,.396*q.y-.093*q.x+129.);
    vec3 microLeaf=raw(leafUV,.0)-raw(leafUV,1.75);
    signedDetail+=light(microLeaf)*(.203+.115*erase)*smoothstep(.012,.127,mean.g-mean.b);
    vec2 v=vec2(q.x*.72+q.y*.17,q.y*.294+104.);
    float broken=light(raw(v,.12))-light(raw(v,2.96));
    signedDetail+=broken*.397*erase;
    float edge=light(fine)-lumin;
    float print=light(orig)-light(fine);
    float excursion=(.87-.579*erase)*edge+signedDetail+(.83-.7*erase)*print;
    excursion+=.12*(light(raw(q+grain.yx*21.,.34))-lumin)*erase;
    excursion*=1.-.51*blue*smoothstep(.44,.76,lumin);
    vec3 pool=mean+(mean-.52)*.149;
    float diffuse=smoothstep(.09,.59,lumin)*(1.-smoothstep(.76,.93,lumin));
    float contrast=lumin+excursion;
    vec3 tree=pool+excursion*vec3(.714,.771,.515);
    vec3 deep=vec3(.018,.031,.012);
    tree=mix(deep,tree,smoothstep(.035,.167,contrast));
    vec3 sky=mix(vec3(.033,.063,.139),vec3(.55,.735,1.),smoothstep(.054,.635,contrast));
    sky=mix(sky,vec3(.929,.97,1.),smoothstep(.596,.949,contrast));
    sky=mix(sky,mean+excursion,.73);
    vec3 src=mix(tree,sky,blue);
    float silver=smoothstep(.631,.777,contrast+.018*blue+.014*diffuse);
    float pearly=pow(clamp(.42+contrast*.62,0.,1.),3.);
    src=mix(src,vec3(.912,.951,.992)*(.94+.086*pearly),silver*(1.-.73*blue));
    src=mix(src,orig,.102*(1.-erase));
    src+=vec3(.026,.025,-.004)*green;
    src=mix(src,mean+vec3(.061,.057,.021)*green,.107);
    src=mix(src,src*vec3(.993,1.013,1.036),blue);
    src=mix(src,(src-.327)*vec3(1.015,1.014,1.05)+.320,.81);
    float glassy=smoothstep(.39,.8,light(src));
    src+=vec3(.004,-.004,.009)*glassy;
    frag=vec4(clamp(src,0.,1.),1.);
  }`;
  const dropVertex=`#version 300 es
  precision highp float;
  layout(location=0) in vec4 impact;
  layout(location=1) in vec4 wave;
  uniform float aspect;
  out vec2 relative;
  flat out vec4 impulse;
  flat out vec2 optics;
  void main(){
    vec2 local=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
    float age=impact.z,d=impact.y;
    float spread=.0125+.021*age;
    float extent=.01+wave.x*age+2.95*spread;
    relative=local*extent;
    float ellipse=.431+.242*d;
    float size=(.737+.51*d)*mix(.59,1.,smoothstep(.35,1.56,aspect));
    vec2 st=impact.xy+relative*size*vec2(1./aspect,ellipse);
    gl_Position=vec4(st.x*2.-1.,1.-st.y*2.,0.,1.);
    impulse=vec4(age,impact.w,wave.x,wave.y);
    optics=wave.zw;
  }`;
  const drops=`#version 300 es
  precision highp float;
  in vec2 relative;
  flat in vec4 impulse;
  flat in vec2 optics;
  out vec4 outSlope;
  float G(float x){return exp(-x*x);}
  void main(){
    float age=impulse.x,power=impulse.y;
    if(age<0.)discard;
    float radius=length(relative);
    float c=impulse.z;
    float front=.001+c*age+.007*(1.-exp(-age*24.));
    float width=.0106+.0179*age;
    float q=radius-front;
    if(abs(q)>width*2.7&&age>.144)discard;
    vec2 n=relative/max(radius,.00001);
    float phi=optics.x;
    vec2 p=relative;
    float irregular=.0022*sin(phi+p.x*43.+p.y*31.-age*2.3)+.00143*sin(2.1*phi+p.y*92.-p.x*21.+age*1.9)
                   +.00096*sin(p.y*171.+p.x*121.+phi*.33-age*2.4);
    q+=irregular*smoothstep(.0,.875,age);
    float u=q/width;
    float k=impulse.w/(1.+.115*age);
    float angle=k*q-.83*u*u+age*(4.8+2.1*optics.y)+phi*.10;
    float fade=(1.-smoothstep(1.34,2.56,age))*exp(-age*.82)/sqrt(1.+age*1.9);
    float profile=sin(angle)+.073*sin(angle*1.93-.3);
    float derivative=(cos(angle)+.143*cos(angle*1.93-.3))*(1.-1.66*u/(k*width))-(2.*u/(k*width))*profile;
    float fluctuation=.72+.165*sin(phi+relative.y*78.+relative.x*95.-age*4.)+.109*sin(relative.y*211.+relative.x*81.+age*8.+phi);
    float grad=G(u)*derivative*fade*power*fluctuation*smoothstep(0.,.0047,radius);
    grad+=.21*G((u+.95)*.925)*cos(angle*.74-age*7.+phi)*fade*power;
    if(age<.152){
       float s=.0026+.017*age;
       grad+=2.03*radius/s*G(radius/s)*power*exp(-age*24.);
       float tau=age/.152;
       grad+=G((tau-.32)/.238)*(.49+power*.3)*G((radius-.0041-.009*tau)/.0024)*cos(radius*670.-age*31.);
       grad-=power*G((radius-.0024)/.0027)*G((tau-.52)/.24);
    }
    vec2 slope=grad*n;
    outSlope=vec4(max(slope,0.),max(-slope,0.))*.397;
  }`;
  const rainVert=`#version 300 es
  precision highp float;
  layout(location=0) in vec4 impact;
  layout(location=1) in vec4 wave;
  uniform vec2 res;
  uniform float wind;
  out vec2 uvLocal;
  flat out vec4 attr;
  flat out vec2 centre;
  void main(){
    vec2 id=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
    float age=impact.z,energy=min(1.25,impact.w);
    if(age<-.126||age>.176){
      gl_Position=vec4(2.,2.,0.,1.);uvLocal=vec2(0);attr=vec4(0);centre=vec2(0);return;
    }
    float scale=(.68+.57*impact.y)*(.76+.46*energy)*mix(.59,1.,smoothstep(.35,1.56,res.x/res.y));
    float size=age<0.?.032:.028;
    vec2 pos=impact.xy;
    if(age<0.)pos+=vec2(.075*wind,.84)*age*.99;
    centre=pos;
    attr=vec4(age,energy,wave.z,wave.w);
    uvLocal=id*size;
    pos+=uvLocal*scale*vec2(res.y/res.x,1.);
    gl_Position=vec4(pos.x*2.-1.,1.-pos.y*2.,0.,1.);
  }`;
  const rainFrag=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D environment;
  uniform vec2 res;
  uniform float wind;
  in vec2 uvLocal;
  flat in vec4 attr;
  flat in vec2 centre;
  out vec4 outPixel;
  float g(float v){return exp(-v*v);}
  vec3 reflectSky(vec2 point){return textureLod(environment,clamp((point+.15)/1.30,.001,.999),1.8).rgb;}
  void main(){
    float age=attr.x;
    float energy=attr.y;
    float phase=attr.z;
    float scale=(.68+.57*centre.y)*mix(.59,1.,smoothstep(.35,1.56,res.x/res.y));
    float px=1./(res.y*scale);
    vec2 p=uvLocal;
    if(age<0.){
      float tilt=.0893*wind;
      float along=p.y/.016;
      float stroke=g((p.x-p.y*tilt)/max(.00078,px*.62))*g(along);
      float fade=smoothstep(-.126,-.06,age)*(1.-smoothstep(-.016,0.,age));
      float bright=stroke*fade*.145*(.54+.43*energy);
      if(bright<.007)discard;
      outPixel=vec4(vec3(.86,.96,1.),bright);return;
    }
    float tm=age/.176;
    float minimumD=10.,rad=.001;
    vec2 ball=vec2(0.);
    for(int j=0;j<4;j++){
      float i=float(j);
      float theta=phase+i*2.38;
      float duration=1.-.1*i;
      float a=tm/duration;
      if(a>1.)continue;
      float rise=4.*a*(1.-a);
      float distance=.002+.018*a*(.69+.24*sin(phase+3.11*i));
      vec2 dir=vec2(cos(theta),sin(theta)*.62);
      vec2 c=distance*dir-vec2(0.,(.008+.006*cos(theta+2.23*i))*rise);
      float radius=(.00075+.00094*energy)*(.95-.09*i)*(.72+.28*rise);
      if(j==0){c=vec2(.002*sin(phase)*tm,-.018*rise*energy);radius*=1.44;}
      vec2 offset=p-c;
      float d=length(offset)-radius;
      if(d<minimumD){minimumD=d;rad=radius;ball=offset;}
    }
    float aa=max(.00025,px*.42);
    float mask=1.-smoothstep(-aa,aa,minimumD);
    mask*=smoothstep(.0,.07,tm)*(1.-smoothstep(.70,1.,tm));
    if(mask<.015)discard;
    vec2 s=ball/max(rad,.0001);
    float z=sqrt(max(0.,1.-dot(s,s)));
    vec3 n=normalize(vec3(s,z+.015));
    float spec=pow(clamp(dot(n,normalize(vec3(-.45,-.55,.77))),0.,1.),11.);
    float edge=pow(max(0.,1.-n.z),2.0);
    vec3 reflection=reflectSky(centre+n.xy*.22);
    vec3 transmitted=reflectSky(centre-n.xy*.105);
    vec3 color=mix(transmitted*.70,reflection,.36+.45*edge);
    color+=vec3(.94,.97,1.)*(spec*.97+.27*edge+.064);
    outPixel=vec4(min(vec3(1.),color),mask*.70);
  }`;
  const water=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D environment,slopes;
  uniform vec2 res,look;
  uniform float breeze,time,depth;
  in vec2 uv;
  out vec4 frag;
  float sat(float x){return clamp(x,0.,1.);}
  float G(float x){return exp(-x*x);}
  vec3 env(vec2 p,float lod){return textureLod(environment,clamp((p+.15)/1.30,.001,.999),lod).rgb;}
  void main(){
    float aspect=res.x/res.y;
    vec2 p=vec2((uv.x-.5)*aspect,(uv.y-.5)*1.90);
    float t=time;
    vec4 h=texture(slopes,vec2(uv.x,1.-uv.y));
    vec2 rain=(h.xy-h.zw)*2.5188917;
    // A few trains of low-amplitude wind waves. Their temporal frequencies are integer
    // harmonics of the 20-second period. There is no oscillating full-frame distortion.
    float s0=sin(dot(p,vec2(8.41,13.6))+t*2.);
    float s1=sin(dot(p,vec2(-21.5,36.1))-t*5.);
    float s2=sin(dot(p,vec2(52.5,70.4))+s0*1.3-t*5.);
    float s3=sin(dot(p,vec2(-96.1,65.4))+s1*1.2+t*9.);
    float s4=sin(dot(p,vec2(108.1,156.3))+s1*1.65-t*11.);
    float s5=sin(dot(p,vec2(-161.2,241.6))+s2*1.25+t*13.);
    vec2 rip=vec2(.54*s0-.63*s1+.44*s2-.33*s3+.19*s4-.094*s5,
                   .84*s0+.86*s1+.55*s2+.21*s3+.31*s4+.142*s5);
    float local=.56+.16*sin(4.8*p.y+9.7*p.x-t)+.16*sin(9.1*p.y-3.55*p.x+t*2.);
    vec2 wind=rip*local*(.48+.52*breeze);
    float s6=sin(dot(p,vec2(46.,318.))+s3*1.53+s1-t*16.);
    float s7=sin(dot(p,vec2(-218.,367.))+s2*.93+s1*.76+t*19.);
    vec2 drift=(wind+vec2(.107*s6-.081*s7,.137*s6+.092*s7))*vec2(.00143,.00182);
    vec2 ray=rain/(1.+.42*dot(rain,rain));
    float portrait=1.-smoothstep(.48,1.69,aspect);
    vec2 field=vec2(mix(1.,.419,portrait),1.);
    vec2 base=(uv-.5)*field+.5+look*vec2(.005,.006)*depth;
    vec2 extent=base+drift+ray*vec2(.212,.285);
    vec2 da=dFdx(extent),db=dFdy(extent);
    vec2 major=dot(da,da)>dot(db,db)?da:db;
    float footprint=max(length(da*res),length(db*res));
    float lod=clamp(log2(max(1.,footprint))*.817,.0,4.62);
    vec3 pool=env(extent,lod);
    if(footprint>2.4){
       vec3 band=.5*(env(extent+major*.252,lod)+env(extent-major*.252,lod));
       pool=mix(pool,band,.57*smoothstep(2.4,6.5,footprint));
    }
    float strength=length(rain);
    vec2 der=rain+.008*wind;
    vec3 normal=normalize(vec3(-der*.43,1.));
    vec3 view=normalize(vec3(.26*(uv.x-.5),-.92,.469+.328*uv.y));
    vec3 refl=reflect(-view,normal);
    float fres=.025+.975*pow(1.-sat(dot(normal,view)),4.5);
    float reach=smoothstep(.014,.19,strength);
    float facing=dot(normal,normalize(vec3(.032,-.27,.97)));
    float reflection=pow(sat(facing),42.);
    float hot=pow(sat(dot(refl,normalize(vec3(.005,.84,.54)))),477.);
    vec3 c=pool;
    // Distant openings in the canopy flash only on appropriately tilted facets.
    vec2 br=vec2(.365,.369)+vec2(.060,.081)*sin(3.1*p.yx+p.y+t*2.);
    vec2 patchDir=normalize(br-base+vec2(.002));
    float aperture=dot(der,patchDir);
    float irregularity=clamp(.44+.32*s1+.16*s0+.10*s4,.03,1.);
    float angular=G((aperture-.178-.051*irregularity)/.051)*smoothstep(.027,.205,strength);
    float reflectedPatch=angular*(.65+.35*irregularity);
    c=mix(c,vec3(.887,.934,.998),reflectedPatch*.62);
    c*=1.-.23*smoothstep(.02,.35,-rain.y+.28*rain.x);
    c+=vec3(.098,.125,.163)*reflection*reach;
    c=mix(c,vec3(.937,.972,1.),sat(max(0.,fres-.10)*1.03+hot*.24*reach));
    c*=1.-.087*dot(uv-.5,uv-.5);
    frag=vec4(clamp(c,0.,1.),1.);
  }`;
  const frac=x=>x-Math.floor(x);
  const hash=n=>frac(Math.sin(n*143.724+517.345)*27131.866);
  scenes.forest=(canvas)=>{
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,desynchronized:false,premultipliedAlpha:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl)throw new Error('WebGL 2 is required for the rain reflections.');
    const image=window.TideAssets?.forest;
    if(!image?.naturalWidth)throw new Error('The rain-pool image has not been decoded.');
    const fp16=Boolean(gl.getExtension("EXT_color_buffer_float"));
    const store=[],hold=(o,remove)=>{store.push(()=>gl[remove](o));return o;};
    function shader(type,source){
      const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    function program(vs,fs,keys){
      const v=shader(gl.VERTEX_SHADER,vs),f=shader(gl.FRAGMENT_SHADER,fs),p=hold(gl.createProgram(),'deleteProgram');
      gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);gl.deleteShader(v);gl.deleteShader(f);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      const u={p};for(const k of keys.split(' '))u[k]=gl.getUniformLocation(p,k);return u;
    }
    function tex(mips){
      const t=hold(gl.createTexture(),'deleteTexture');gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mips?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return t;
    }
    const bind=(t,i=0)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t)};
    function target(targetTex,width,height){
      const useF16=fp16&&targetTex===waves;
      bind(targetTex);gl.texImage2D(gl.TEXTURE_2D,0,useF16?gl.RGBA16F:gl.RGBA8,width,height,0,gl.RGBA,useF16?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,targetTex,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Water rendering surface incomplete.');
      gl.viewport(0,0,width,height);
    }
    const sparkles=program(rainVert,rainFrag,'environment res wind');
    const env=program(quad,canopy,'trees'),packets=program(dropVertex,drops,'aspect'),plane=program(quad,water,'res look breeze time depth environment slopes');
    const vao=hold(gl.createVertexArray(),'deleteVertexArray'),empty=hold(gl.createVertexArray(),'deleteVertexArray'),buffer=hold(gl.createBuffer(),'deleteBuffer');
    const framebuffer=hold(gl.createFramebuffer(),'deleteFramebuffer');
    gl.activeTexture(gl.TEXTURE0);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.BLEND);
    // Physically remove the surrounding viewer before building a mip pyramid.
    const photo=document.createElement('canvas');photo.width=1120;photo.height=1920;
    photo.getContext('2d',{alpha:false}).drawImage(image,80,120,1120,1920,0,0,1120,1920);
    const src=tex(true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,photo);gl.generateMipmap(gl.TEXTURE_2D);
    photo.width=photo.height=1;
    const backdrop=tex(true),waves=tex(false),maxSide=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const bw=Math.min(maxSide,3072),bh=Math.round(bw*.6125);
    gl.bindVertexArray(empty);target(backdrop,bw,bh);gl.useProgram(env.p);bind(src);gl.uniform1i(env.trees,0);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(backdrop);gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    const cap=120,data=new Float32Array(8*cap);
    gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
    for(let j=0;j<2;j++){gl.enableVertexAttribArray(j);gl.vertexAttribDivisor(j,1);gl.vertexAttribPointer(j,4,gl.FLOAT,false,32,j*16)}
    let sizeW=0,sizeH=0,count=0,dead=false;
    function add(x,y,age,power,speed,freq,phase,seed){
      if(count>=cap||age<-.15||age>2.57)return;
      let j=count++*8;data[j++]=x;data[j++]=y;data[j++]=age;data[j++]=power;data[j++]=speed;data[j++]=freq;data[j++]=phase;data[j]=seed;
    }
    function render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
      if(dead)return;
      const width=canvas.width,height=canvas.height;if(!width||!height)return;
      const ratio=width/height;
      const quality=Math.min(1.20,3456/width,1944/height);
      const mw=Math.min(maxSide,Math.max(2,Math.round(quality*width))),mh=Math.min(maxSide,Math.max(2,Math.round(quality*height)));
      gl.disable(gl.SCISSOR_TEST);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
      if(mw!==sizeW||mh!==sizeH){target(waves,mw,mh);sizeW=mw;sizeH=mh}
      else{gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.viewport(0,0,mw,mh)}
      count=0;
      const time=((t%20)+20)%20;
      // The observer sees a quiet, slightly slowed shower. Seed the complete period,
      // including incoming wavefronts born during the previous period.
      const total=196,cycle=total/16.2,tempo=total/cycle;
      const phase=(time-2.78)*(cycle/20)+2.78;
      const start=Math.floor((phase-2.64)*tempo);
      for(let i=start;i<=Math.floor((phase+.156)*tempo);i++){
        const seed=((i%total+total)%total)*7.6+111.372;
        const life=phase-(i+.08+hash(seed+1)*.84)/tempo;
        const u=hash(seed+14.786)*1.102-.051,v=hash(seed+51.421)*1.130-.065;
        const velocity=.103+.078*hash(seed+5.67),energy=.309+.807*hash(seed+157.)**1.47;
        add(u,v,life,energy*(.87+.13*wind),velocity,173+94*hash(seed+6.9),hash(seed+11.13)*6.283,hash(seed+18.42));
      }
      for(const hit of taps)if(hit&&Number.isFinite(hit.age)&&Number.isFinite(hit.x)&&Number.isFinite(hit.y))add(hit.x,hit.y,hit.age,1.31,.186,321,1.03,0);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.bindVertexArray(vao);gl.useProgram(packets.p);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,count*8);
      gl.uniform1f(packets.aspect,ratio);
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE);gl.drawArraysInstanced(gl.TRIANGLES,0,3,count);
      gl.disable(gl.BLEND);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);gl.useProgram(plane.p);
      gl.bindVertexArray(empty);bind(backdrop,0);bind(waves,1);gl.uniform1i(plane.environment,0);gl.uniform1i(plane.slopes,1);
      gl.uniform2f(plane.res,width,height);gl.uniform2f(plane.look,x,y);gl.uniform1f(plane.time,time*Math.PI*.1);gl.uniform1f(plane.depth,depth);gl.uniform1f(plane.breeze,wind);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindVertexArray(vao);gl.useProgram(sparkles.p);
      gl.uniform1i(sparkles.environment,0);gl.uniform1f(sparkles.wind,wind);gl.uniform2f(sparkles.res,width,height);
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES,0,3,count);
      gl.disable(gl.BLEND);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.activeTexture(gl.TEXTURE0);
    }
    return {render,dispose(){if(dead)return;dead=true;gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(null);gl.useProgram(null);while(store.length)store.pop()()}};
  };
})();

;
(() => {
  'use strict';
  const scenes = window.TideCloseScenes = window.TideCloseScenes || {};
  // All coordinates refer to the 1284-wide photograph. The decoded texture
  // contains neither the status bar above it nor the control strip below it.
  const top = 348, bottom = 1800, width = 1284;
  function coast(image) {
    const plate = document.createElement('canvas');
    const scale = image.naturalWidth / width;
    plate.width = width; plate.height = bottom - top;
    const ctx = plate.getContext('2d', {willReadFrequently:true});
    ctx.drawImage(image, 0,top*scale,width*scale,plate.height*scale, 0,0,width,plate.height);
    const raw = ctx.getImageData(0,0,width,plate.height), p = raw.data;
    // The small clear-sky gap under the overhang is the only cutout. The
    // reflected cliff, headland, and their waterline stay on one continuous plate.
    const lim = (x) => Math.max(0, Math.min(1,x));
    const sky=new Uint8Array(width*(1002-top)), todo=new Int32Array(sky.length);
    let fillCount=1;
    todo[0]=(556-top)*width+735;sky[todo[0]]=1;
    for(let cursor=0;cursor<fillCount;cursor++){
      const i=todo[cursor];
      for(const j of [i-1,i+1,i-width,i+width]){
        if(j<0||j>=sky.length||sky[j])continue;
        const z=j*4;
        if(p[z+2]>182 && p[z+1]>130 && p[z+2]-p[z]>32 && p[z+2]-p[z+1]>13){
          sky[j]=1;todo[fillCount++]=j;
        }
      }
    }
    for(let y=top;y<1002;y++) {
      const sy = Math.max(494,y);
      const z = ((sy-top)*width+681)*4;
      const r=p[z],g=p[z+1],b=p[z+2];
      for(let x=274;x<1160;x++){
        const j=(y-top)*width+x, i=j*4;
        if(!(sky[j]||sky[j-1]||sky[j+1]||sky[j-width]||sky[j+width]||sky[j-2]||sky[j+2]||sky[j-2*width]||sky[j+2*width])) continue;
        const rg = Math.abs(r-p[i]), gg=Math.abs(g-p[i+1]),bg=Math.abs(b-p[i+2]);
        const d=rg*.22+gg*.34+bg*.44;
        let a = lim((d-22)/86);
        if(y<419 || p[i+2]-p[i]<14 || p[i+2]<116) a=1;
        if(a>0 && a<1) {
          const v=.43*(1-a);
          p[i]=(p[i]-v*r)/(1-v);
          p[i+1]=(p[i+1]-v*g)/(1-v);
          p[i+2]=(p[i+2]-v*b)/(1-v);
        }
        p[i+3]=Math.round(255*a);
      }
    }
    // Extend pigment into transparent texels before filtering. In particular,
    // no blue sky can leak onto the shadow where it crosses the sunlit stack.
    const copy=p.slice(0,4*width*(948-top));
    for(let y=420;y<936;y++){
      for(let x=285;x<1143;x++){
        const j=(y-top)*width+x, i=j*4;
        if(copy[i+3]===255 && copy[i+3-4]===255 && copy[i+3+4]===255 && copy[i+3-width*4]===255 && copy[i+3+width*4]===255)continue;
        let sum=0,rs=0,gs=0,bs=0;
        for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){
          const k=4*(j+a*width+b);
          if(copy[k+3]<252 || copy[k+2]-copy[k]>60)continue;
          const w=1/(1+a*a+b*b);sum+=w;
          rs+=copy[k]*w;gs+=copy[k+1]*w;bs+=copy[k+2]*w;
        }
        if(!sum)continue;
        const blend=copy[i+3]>.99*255?.35:1;
        p[i]=copy[i]+(rs/sum-copy[i])*blend;
        p[i+1]=copy[i+1]+(gs/sum-copy[i+1])*blend;
        p[i+2]=copy[i+2]+(bs/sum-copy[i+2])*blend;
      }
    }
    for(let y=420;y<936;y++)for(let x=286;x<1142;x++){
      const j=(y-top)*width+x,i=4*j;
      if(!(sky[j-3]||sky[j+3]||sky[j+width*3]||sky[j-width*3]||sky[j]))continue;
      if(p[i+3]===0 && sky[j-3]&&sky[j+3]&&sky[j+width*3]&&sky[j-width*3])continue;
      p[i]=Math.max(p[i],.76*p[i+1]-1);
      p[i+2]=Math.min(p[i+2],1.08*p[i+1]+3);
    }
    // Signed distance to the sea boundary, in the same optical space as the
    // image. Taper to zero before displacement can reach rock or sky.
    const edge=[[380,28],[1190,26],[1184,36],[1181,54],[1189,62],[1175,84],[1168,90],
    [1171,113],[1164,142],[1153,161],[1157,184],[1167,197],[1169,213],[1186,247],
    [1184,263],[1191,280],[1184,295],[1176,304],[1170,325],[1161,330],[1152,344],
    [1156,386],[1153,402],[1141,407],[1138,420],[1132,422],[1120,449],[1097,454],
    [1085,465],[1065,472],[1051,480],[1048,499],[1038,520],[1036,532],[1015,551],
    [1015,560],[1049,600],[1055,620],[1084,665],[1101,670],[103,670],[110,601],
    [104,572],[99,546],[114,519],[126,484],[124,453],[110,426],[100,419],[93,376],
    [76,348],[58,303],[42,270],[34,247],[44,216],[38,204],[38,187],[132,176],
    [194,154],[244,151],[317,141],[375,130],[384,119],[389,101],[389,89],[392,78],[387,54]];
    const sea = document.createElement('canvas');
    sea.width=width;sea.height=bottom-1130;
    const c=sea.getContext('2d',{willReadFrequently:true});
    c.beginPath(); for(const pt of edge)c.lineTo(...pt); c.closePath();c.fill();
    const bits=c.getImageData(0,0,width,sea.height).data;
    const dist=new Uint16Array(width*sea.height);
    for(let i=0;i<dist.length;i++) dist[i]=bits[i*4+3]>190 ? 4096 : 0;
    for(let i=width+1;i<dist.length;i++) if(dist[i])
      dist[i]=Math.min(dist[i-1]+3,dist[i-width]+3,dist[i-width-1]+4,dist[i-width+1]+4,dist[i]);
    for(let i=dist.length-width-2;i>=0;i--) if(dist[i])
      dist[i]=Math.min(dist[i+1]+3,dist[i+width]+3,dist[i+width+1]+4,dist[i+width-1]+4,dist[i]);
    for(let i=0;i<dist.length;i++)p[((1130-top)*width+i)*4+3]=Math.min(255,dist[i]*3);
    return new Uint8Array(p.buffer);
  }

  // Band-limited, tileable wave packets. RGB store two quadrature phases
  // and a second, independent band for changing reflections.
  function packets(){
    const N=256,data=new Uint8Array(4*N*N), v=new Float32Array(4*N*N);
    let state=287946;
    const rnd=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
    const TAU=2*Math.PI;
    for(let j=0;j<56;j++){
      const th=(rnd()-.5)*2.6, k=3.25+10*rnd()**1.85;
      const ax=Math.round(k*Math.sin(th)), ay=Math.round(k*Math.cos(th));
      const add=j%2*2,m=(.55+rnd()*.6)/Math.sqrt(28),ph=TAU*rnd();
      const cs=new Float32Array(N),sn=new Float32Array(N);
      for(let x=0;x<N;x++){cs[x]=m*Math.cos(x*TAU/N+ph);sn[x]=m*Math.sin(x*TAU/N+ph);}
      for(let y=0;y<N;y++) for(let x=0;x<N;x++) {
        const i=(y*N+x)*4+add, L=(x*ax+y*ay)&255;
        v[i]+=cs[L];v[i+1]+=sn[L];
      }
    }
    for(let i=0;i<v.length;i++)data[i]=Math.max(0,Math.min(255,Math.round(127.5+v[i]*61)));
    return data;
  }
  const vs=`#version 300 es
  out vec2 st;
  void main(){
    vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
    st=vec2(p.x,1.-p.y);
    gl_Position=vec4(p*2.-1.,0.,1.);
  }`;
  const fs=`#version 300 es
  precision highp float;
  in vec2 st;
  out vec4 outColor;
  uniform sampler2D frame, surf;
  uniform float aspect, wind, phase;
  uniform vec3 taps[5];
  uniform vec2 cursor;
  const vec2 size=vec2(1284.,1452.);
  const float TAU=6.28318530718;
  vec2 map(vec2 p){return (p-vec2(0.,348.))/size;}
  vec4 photo(vec2 p){return textureLod(frame,map(p),0.);}
  vec4 cubic(vec2 p){
    vec2 uv=p-vec2(0.,348.);
    vec2 c=floor(uv-.5)+.5;
    vec2 f=uv-c,f2=f*f,f3=f2*f;
    vec2 a=-.5*f3+f2-.5*f, b=1.+1.5*f3-2.5*f2;
    vec2 d=.5*(f3-f2), e=1.-a-b-d;
    vec2 mixW=b+e;
    vec2 lp=(c-1.)/size, mp=(c+e/mixW)/size, rp=(c+2.)/size;
    vec4 val=
        textureLod(frame,lp,0.)*a.x*a.y+
        textureLod(frame,vec2(mp.x,lp.y),0.)*mixW.x*a.y+
        textureLod(frame,vec2(rp.x,lp.y),0.)*d.x*a.y+
        textureLod(frame,vec2(lp.x,mp.y),0.)*a.x*mixW.y+
        textureLod(frame,mp,0.)*mixW.x*mixW.y+
        textureLod(frame,vec2(rp.x,mp.y),0.)*d.x*mixW.y+
        textureLod(frame,vec2(lp.x,rp.y),0.)*a.x*d.y+
        textureLod(frame,vec2(mp.x,rp.y),0.)*mixW.x*d.y+
        textureLod(frame,rp,0.)*d.x*d.y;
    return clamp(val,0.,1.);
  }
  float grain(vec2 q){
    vec3 v=fract(q.xyx*vec3(.1031,.1030,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z)-.5;
  }
  vec3 lo(vec2 p,float l){return textureLod(frame,map(p),l).rgb;}
  vec2 wave(vec2 p,float n,float offset){
    vec4 z=textureLod(surf,p,0.)*2.-1.;
    float a=-phase*n+offset;
    vec2 f=vec2(cos(a),sin(a));return vec2(dot(z.rg,f),dot(z.ba,f));
  }
  vec2 viewport(vec2 uv){
    return (uv-.5)*min(vec2(1.),vec2(aspect/(16./9.),(16./9.)/aspect))+.5;
  }
  vec2 perspective(vec2 uv){
    float dy=uv.y-.435;
    return vec2(644.+(uv.x-.5)*1268.,1157.+dy*716.+max(0.,dy)*max(0.,dy)*391.);
  }
  vec2 roof(vec2 uv){return vec2(284.,380.)+uv*vec2(930.,523.125);}
  vec3 sea(vec2 uv,vec2 pt,vec4 base){
    float d=max(.0,(pt.y-1157.)/540.);
    float cut=smoothstep(.07,.76,base.a);
    float strength=clamp(.54+.46*wind,.2,1.46);
    // Orbital motion grows continuously toward the lens. Four dispersive
    // bands use integer temporal harmonics so both position and speed loop.
    vec2 q=vec2((pt.x-720.)/(570.+234.*d),log(1.+d*1.85)*1.03);
    vec2 A=wave(q+vec2(.09,.18),-5.,.1);
    vec2 B=wave(q*vec2(1.86,2.42)+vec2(.56,.2)+A*.013,-8.,1.21);
    vec2 C=wave(q*vec2(3.7,4.82)+vec2(.5,.79)+.011*B,-11.,.74);
    vec2 D=wave(q*vec2(6.42,9.27)+vec2(.08,.63)+.007*C,-14.,.128);
    vec2 shift=(A*vec2(6.5,5.9)+B*vec2(3.55,2.7)+C*vec2(1.46,1.14)+D*vec2(.52,.46));
    shift*=vec2(.21+.96*d,.089+1.1*d)*strength;
    shift+=vec2(.7*cos(phase*3.+q.x*2.),1.4*sin(phase*4.+q.y*4.))*d;
    shift+=cursor*vec2(1.4,.72)*d;
    float strike=0.;
    for(int i=0;i<5;i++){
      vec3 tap=taps[i];if(tap.z<0.||tap.z>3.75)continue;
      vec2 tc=viewport(tap.xy), cp=perspective(tc);
      if(cp.y<1161.||photo(cp).a<.24||photo(roof(tc)).a>.35) continue;
      float z=max(.005,(cp.y-1157.)/540.);
      vec2 r=(pt-cp)/vec2(.61+.59*z,.125+.50*z);
      float l=length(r), a=tap.z, w=l-a*126.;
      float k=sin(w*.37+.75*A.x+.25*B.y)*exp(-w*w/(430.+a*645.)-a*1.18)*smoothstep(.0,.075,a)*(1.-smoothstep(2.5,3.75,a));
      shift+=k*r/max(1.,l)*vec2(7.6,5.8);
      strike+=k;
    }
    shift*=cut;
    vec2 u=pt+shift;
    vec3 baseFlow=cubic(u).rgb;
    vec3 low=lo(u,2.7);
    vec3 high=baseFlow-low;
    // Fine glints are real brightness differences in the water. Exchange
    // a small fraction with the adjacent wave face as it rolls toward us.
    vec2 alt=u+vec2(3.5,2.4)*(B+C*.61)*(.38+d);
    vec3 micro=photo(alt).rgb-lo(alt,1.75);
    float tilt=(A.y*.064+B.x*.05+C.y*.03+D.x*.013)*strength;
    float form=.15+.11*B.y;
    vec3 motion=baseFlow+form*(micro-(baseFlow-lo(u,1.75)))+high*tilt*1.8;
    motion+=vec3(.47,.77,.92)*(tilt*(.2+.68*d)+strike*.084);
    motion+=vec3(-.009,.021,.023)*smoothstep(.14,.78,d)*(.35+low.g);
    motion*=vec3(.954,.989,1.007);
    return mix(base.rgb,motion,smoothstep(.0,.14,base.a));
  }
  void main(){
    vec2 uv=viewport(st);
    vec2 p=perspective(uv),r=roof(uv);
    vec4 wall=cubic(r),base=photo(p);
    vec3 rgb=base.rgb;
    if(wall.a<.999 && (p.y<1131. || base.a<.01)) rgb=cubic(p).rgb;
    if(wall.a<.999 && p.y>1131. && base.a>.001)rgb=sea(uv,p,base);
    if(p.y<1157.){
      float k=smoothstep(2.,287.,1157.-p.y);
      float air=smoothstep(.06,.18,base.b-base.r)*smoothstep(.55,.85,base.b);
      rgb-=vec3(.076,.043,.008)*k*air;
    }
    vec3 cliff=wall.rgb*vec3(.751,.794,.843);
    if(wall.a>.50){
      vec3 f=wall.rgb-lo(r,2.2);
      vec3 light=wall.rgb-lo(r,3.8);
      float inside=textureLod(frame,map(r),2.0).a;
      cliff+=clamp(.119*f+.053*light,-.014,.019)*smoothstep(.91,.999,inside);
    }
    rgb=mix(rgb,cliff,wall.a);
    vec2 v=(uv-.5)*vec2(1.,.87);
    rgb*=1.-.078*smoothstep(.23,.67,length(v));
    float film=grain(gl_FragCoord.xy);
    rgb+=film*mix(.007,.015,(1.-smoothstep(.03,.36,rgb.g)));
    outColor=vec4(clamp(rgb,0.,1.),1.);
  }`;
  scenes.cave = function(canvas){
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl) throw Error('WebGL 2 is required for the sea cave.');
    const prg=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const s=gl.createShader(type);
      gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(prg,s);gl.deleteShader(s);
    }
    gl.linkProgram(prg);
    if(!gl.getProgramParameter(prg,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prg));
    gl.useProgram(prg);
    const loc=name=>gl.getUniformLocation(prg,name);
    const uniforms=['phase','aspect','wind','cursor','taps[0]'].map(loc);
    const textures=[];
    function tex(unit,name,src,w,h,wrap){
      const x=gl.createTexture();textures.push(x);
      gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,x);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,src);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap);
      gl.generateMipmap(gl.TEXTURE_2D);gl.uniform1i(loc(name),unit);
    }
    tex(0,'frame',coast(window.TideAssets.cave),width,bottom-top,gl.CLAMP_TO_EDGE);
    tex(1,'surf',packets(),256,256,gl.REPEAT);
    const tapsArray=new Float32Array(15);
    return {
      render({t=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
        gl.viewport(0,0,canvas.width,canvas.height);
        gl.uniform1f(uniforms[0],(((t%20)+20)%20)*Math.PI/10);
        gl.uniform1f(uniforms[1],canvas.width/Math.max(1,canvas.height));
        gl.uniform1f(uniforms[2],wind);gl.uniform2f(uniforms[3],x*depth,y*depth);
        for(let i=0;i<5;i++){
          const tap=taps[taps.length-i-1];
          tapsArray[3*i]=tap?.x??0;tapsArray[3*i+1]=tap?.y??0;tapsArray[3*i+2]=tap?.age??-1;
        }
        gl.uniform3fv(uniforms[4],tapsArray);
        gl.drawArrays(gl.TRIANGLES,0,3);
      },
      dispose(){for(const tex of textures) gl.deleteTexture(tex);gl.deleteProgram(prg);}
    };
  };
})();




;
/* Coastal lift • local photographic study.  All the coordinates below are
   measured on the supplied 1284 by 2778 still, in native photo pixels. */
(() => {
'use strict';
const PI=Math.PI,TAU=2*PI,S=Math.sin,C=Math.cos;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)), mix=(a,b,u)=>a+u*(b-a);
const smooth=(a,b,x)=>{const u=clamp((x-a)/(b-a));return u*u*(3-2*u)};
const fract=x=>x-Math.floor(x);
function target(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function curve(p,x){
 for(let i=2;i<p.length;i+=2)if(p[i]>=x)return mix(p[i-1],p[i+1],clamp((x-p[i-2])/(p[i]-p[i-2])));
 return p[p.length-1];
}
function photoPlate(im){
 const w=1284,h=1576,c=target(w,h),ctx=c.getContext('2d',{willReadFrequently:true});
 // Read only the picture, inside the border and below all status indicators.
 ctx.drawImage(im,34,150,1224,1424,34,150,1224,1424);
 const frame=ctx.getImageData(0,0,w,h),p=frame.data,src=new Uint8ClampedArray(p);
 const pos=(x,y)=>4*(clamp(Math.round(x),34,1257)+w*clamp(Math.round(y),150,1573));
 // The source and donor regions are always disjoint. The soft shoulders of
 // these patches cross-fade into the undisturbed, adjacent swell or cliff.
 function brush(ax,ay,bx,by,r,source,feather=.41){
   const vx=bx-ax,vy=by-ay,dot=Math.max(.01,vx*vx+vy*vy);
   const i0=Math.max(35,Math.floor(Math.min(ax,bx)-r)),i1=Math.min(1256,Math.ceil(Math.max(ax,bx)+r));
   const j0=Math.floor(Math.min(ay,by)-r),j1=Math.ceil(Math.max(ay,by)+r);
   for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
     const dx=i-ax,dy=j-ay,t=clamp((dx*vx+dy*vy)/dot);
     const dist=Math.hypot(dx-vx*t,dy-vy*t),a=1-smooth(r*(1-feather),r,dist);
     if(!a)continue;
     const [x,y,v=1,f=0]=source(i,j),s=pos(x,y),id=4*(i+j*w);
     for(let k=0;k<3;k++)p[id+k]=mix(p[id+k],src[s+k]*v+f,a);
   }
 }
 function clone(ax,ay,bx,by,r,dx,dy,v=1,f=0,feather=.45){
   brush(ax,ay,bx,by,r,(x,y)=>[x+dx,y+dy,v,f],feather);
 }
 // Retreating birds in the high haze, then those above the dark water.
 clone(875,307,908,293,12,-4,36,1.04);
 clone(63,469,112,456,11,8,29,1.07);
 clone(86,463,129,462,12,-9,26,1.11);
 clone(512,415,557,421,13,9,-32,.97);
 clone(660,537,672,508,16,-36,-9,1.04);
 clone(665,528,680,551,12,-37,-15,1.08);
 clone(570,559,612,589,15,18,-45,.92);
 clone(599,589,662,584,16,-7,27,1.06);
 clone(611,577,615,597,10,5,30,1.15);
 clone(304,594,364,605,12,-4,-30,.97);
 clone(333,604,349,609,9,-9,26,1.1);
 clone(540,618,551,638,11,-29,2,1.04);
 clone(431,702,459,715,16,25,-38,.97);
 clone(448,725,473,724,16,39,-27,1);
 clone(466,729,496,758,16,-53,24,1.05);
 clone(554,764,587,770,10,6,-21,.95);
 clone(562,774,566,769,7,-1,-18,1);
 clone(620,749,638,746,7,0,-17,.94);
 clone(317,870,361,848,11,-32,-25,1);
 clone(447,837,453,844,7,6,-17,1);
 clone(647,980,690,982,11,3,-34,.95);
 clone(688,983,750,1014,14,8,-47,.95);
 clone(805,967,888,978,16,-12,-35,1);
 clone(855,980,943,994,19,6,38,.87);
 clone(1124,949,1254,911,27,-24,-53,.94);
 // Patch the diagonal foreground wing against the shadow of the headland.
 // Here the water's irradiance falls off both towards the left and down.
 brush(188,841,305,892,40,(x,y)=>[x-27,y-82,.85,1],.53);
 brush(278,887,428,953,43,(x,y)=>[x-20,y-120,.71,1],.45);
 brush(382,943,496,1005,51,(x,y)=>[x+46,y-128,.67,1],.52);
 brush(398,999,505,1035,47,(x,y)=>[x+28,y-142,.72],.53);
 // The near bird overlaps two contrasting surfaces on the sunlit ridge.
 // Rebuild the ridge from the adjacent section, following its actual slope.
 brush(1002,403,1069,438,37,(x,y)=>[x+104,y-58,.995],.45);
 brush(1026,437,1077,486,44,(x,y)=>[x+109,y-60,1.01],.43);
 brush(1067,477,1117,505,45,(x,y)=>[x+76,y-81,1.01],.43);
 brush(1088,504,1110,548,57,(x,y)=>[x+78,y-96,.973],.42);
 brush(1062,500,1075,554,38,(x,y)=>[x-109,y+51,1.025],.43);
 brush(991,579,1157,577,38,(x,y)=>[x-123,y+57,.99],.52);
 brush(1068,589,1149,604,47,(x,y)=>[x-134,y+49,1.05],.48);
 brush(1090,613,1153,610,36,(x,y)=>[x-160,y+45,.94],.49);
 brush(1141,573,1188,582,23,(x,y)=>[x+34,y-35,1.02],.49);
 // Feather the crease of the foreground outcrop. Its pixels come from the
 // next outcrop lower in the picture; it has its own depth and wind response.
 brush(191,835,270,872,42,(x,y)=>[x-41,y-126,.79],.50);brush(357,972,517,1013,47,(x,y)=>[x+20,y-201,.64],.49);
 clone(245,893,292,907,30,-61,-154,.77);clone(1184,573,1191,586,25,-21,-81,1.03,0,.72);
 const ridge=[432,1580,454,1558,466,1531,492,1499,516,1485,548,1473,584,1461,606,1457,628,1421,639,1394,656,1367,665,1338,688,1308,706,1266,724,1220,747,1194,775,1173,800,1151,828,1108,840,1099,878,1091,912,1080,943,1074,1010,1062,1084,1050,1198,1047];
 const coast=[284,816,317,829,348,816,384,799,407,786,431,775,453,753,470,737,485,723,500,722,517,731,531,752,548,767,576,795,587,801,599,781,613,754,627,733,647,697,658,672,681,653,701,645,731,636,751,634,775,641,805,646,844,644,880,644,909,633,939,620,967,616,992,608,1024,596,1060,578];
 // Pack the surface's material selector into alpha. This texture is uploaded
 // unpremultiplied. 0 = swell, .5 = rock, 1 = grass in direct sunlight.
 
 const turf=target(748,544),ng=turf.getContext('2d'),near=ng.createImageData(748,544),np=near.data;
 for(let j=0;j<544;j++)for(let i=0;i<748;i++){
   const x=i+450,y=j+1030,k=(j*748+i)*4;
   let py=curve(ridge,x)+1.4*S(.32*x)+2.4*S(.052*x)+.68*S(x*.8);
   const a=smooth(-3,10,y-py)*smooth(1038,1110,y)*smooth(458,488,x);
   if(!a)continue;
   let d=pos(x,y);
   if(x>995&&y<1193){const f=1-smooth(9,24,Math.abs(y-(1127+.31*(x-1000)))); const at=pos(x-18,y+36); for(let m=0;m<3;m++)np[k+m]=mix(src[d+m],src[at+m],f); np[k+3]=255*a; continue;}
   for(let m=0;m<3;m++)np[k+m]=src[d+m];np[k+3]=a*255;
 }
 turf.width=turf.height=1;
 // A gentle source-resolution unsharp pass keeps the backlit grass textured
 // during magnification. It does not change the silhouette or the surf.
 const clean=new Uint8ClampedArray(p);
 for(let j=300;j<=1042;j++){
   const edge=curve(coast,j);
   for(let i=34;i<1258;i++){
     const k=(j*w+i)*4;
     const land=smooth(-6,3,i-edge),green=smooth(3,28,p[k+1]-p[k+2])*smooth(28,100,p[k+1]);
     const ac=.18+.19*green;
     for(let m=0;m<3;m++)p[k+m]=clean[k+m]+ac*(clean[k+m]-.25*(clean[k+m-4]+clean[k+m+4]+clean[k+m-w*4]+clean[k+m+w*4]));
     p[k+3]=Math.round(127.5*land*(1+green));
   }
 }
 return {frame,near,source:c};
}
const scenicVS=`#version 300 es
precision highp float;
out vec2 vScreen;
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(p*2.-1.,0.,1.);
 vScreen=vec2(p.x,1.-p.y);
}`;
const scenicFS=`#version 300 es
precision highp float;
in vec2 vScreen;
uniform sampler2D uPlate;
uniform sampler2D uTurf;
uniform vec4 uFrame;
uniform vec4 uWeather;
uniform vec4 uCrop;
uniform vec3 uRing[4];
out vec4 outColor;
vec4 plate(vec2 p){return texture(uPlate,p/vec2(1284.,1576.));}
vec4 turf(vec2 p){return texture(uTurf,(p-vec2(633.,552.))/vec2(748.,544.));}
void main(){
 float u=uFrame.z,wind=uFrame.w;
 vec2 cam=uWeather.xy*uWeather.z;
 vec2 pic=uCrop.xy+vScreen*uCrop.zw;
 vec2 p=pic-cam*vec2(1.45,1.05);
 vec4 still=plate(p);
 float sea=1.-smoothstep(.012,.48,still.a);
 vec3 lit=still.rgb;
 if(sea>.001){
   float a=dot(p,vec2(.018,.073)) - 3.*u + 1.1*sin(.013*p.x+.031*p.y-2.*u);
   float b=dot(p,vec2(-.031,.132))-5.*u+.77*sin(.061*p.y+.012*p.x-3.*u);
   float d=dot(p,vec2(.054,.314))-8.*u+1.66*sin(.044*p.x-.088*p.y+3.*u);
   float f=dot(p,vec2(.127,.58))-12.*u+1.32*sin(.035*p.x-.042*p.y-5.*u);
   float s=sin(a),v=sin(b),j=sin(d),r=sin(f);
   vec2 flow=vec2(1.61*s+.93*v+.68*j+.25*r,.74*sin(a+1.2)+.58*v+.29*j+.13*r);
   float ring=0.;
   for(int i=0;i<4;i++){
     vec3 press=uRing[i];if(press.z<=0.)continue;
     vec2 delta=(vScreen-press.xy)*vec2(1.78,1.);
     delta.y*=1.77;
     float radius=length(delta);
     float q=radius-.225*press.z;
     float push=sin(q*143.)*exp(-130.*q*q-2.04*press.z);
     flow+=2.6*push*delta/max(.001,radius);ring+=push;
   }
   float distanceFade=.52+.48*smoothstep(335.,715.,p.y);
   vec2 at=p+flow*sea*wind*distanceFade;
   vec3 water=plate(at).rgb;
   float crest=plate(at+vec2(.56,-1.53)).g-plate(at-vec2(.23,1.82)).g;
   float glint=smoothstep(.026,.12,crest)*smoothstep(.44,.96,.38*j+.35*v+.41*r);
   float scatter=1.+wind*(.011*s+.012*v+.008*j+.012*r)+.045*ring;
   water=water*scatter+vec3(.79,.9,1.)*(glint*.15+.029*ring);
   lit=mix(lit,water,sea);
 }
 float meadow=smoothstep(.54,.98,still.a);
 if(meadow>.02){
   float breeze=sin(dot(p,vec2(.051,.063))-6.*u+.84*sin(p.x*.057-2.*u));
   float flutter=sin(dot(p,vec2(.157,-.234))-9.*u);
   vec2 shift=vec2(.51,.18)*(breeze+.44*flutter)*wind*meadow;
   lit=mix(lit,plate(p+shift-cam*vec2(1.07,.76)).rgb,meadow)*(1.+.014*breeze*meadow*wind);
 }
 vec2 q=pic-cam*vec2(5.9,3.8);
 if(q.x>633.&&q.y>552.){
   vec4 n=turf(q);
   float body=smoothstep(.11,.61,n.g)*smoothstep(.014,.163,n.g-n.b);
   float gust=sin(dot(q,vec2(.041,.072))-5.*u+1.31*sin(.023*q.x-.028*q.y-2.*u));
   float second=sin(dot(q,vec2(.133,.094))-8.*u+1.07*sin(q.y*.064-3.*u));
   float blade=sin(dot(q,vec2(.237,.353))-13.*u);
   float bend=wind*body*(1.06*gust+.41*second+.2*blade);
   n=turf(q+vec2(1.01,.42)*bend);
   vec3 near=n.rgb*(1.+body*wind*(.026*gust+.014*second+.007*blade));
   lit=mix(lit,near,n.a);
 }
 outColor=vec4(lit,1.);
}`;
function program(gl,vs,fs){
 const p=gl.createProgram();
 for(const [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
   const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
   if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));
   gl.attachShader(p,s);gl.deleteShader(s)
 }
 gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return p;
}
function tex(gl,unit,source,mipmap=false){
 const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
 gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,source.width,source.height,0,gl.RGBA,gl.UNSIGNED_BYTE,source.data);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mipmap?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
 if(mipmap)gl.generateMipmap(gl.TEXTURE_2D);
 return t;
}
// BIRD_ART
const feathers=[
 // Every outline is a soft mask on the original photograph.  Shoulder,
 // carpal joint, wingtip, and tail positions are in the same coordinate space.
 {name:'arctic',box:[230,154,210,143],o:[322,267],L:[310,255,299,211,237,160],R:[333,258,373,258,433,274],tail:[288,263],z:.30,
  mask:'M236 160 Q240 160 246 165 L267 178 Q277 185 286 191 Q307 201 316 213 Q325 230 331 251 Q332 257 345 255 Q369 251 383 259 Q401 266 415 270 Q424 273 433.5 273 L432 276.5 Q423 278 398 269 Q369 258 348 262 Q345 263 350 266 Q355 268 352 279 L354 288 Q351 286 349 280 Q340 283 326 282 Q314 281 305 279 L288 271 L279 269 L279 264 L276 260 L302 259 L303 254 L298 253 L298 247 Q291 236 289 224 Q286 214 277 207 L263 195 L259 192 L256 192 L255 188 L251 186 L245 180 L243 175 Z'},
 {name:'dive',box:[425,695,78,68],o:[465,726],L:[462,723,458,708,429,701],R:[468,727,483,734,497,757],tail:[451,726],z:.54,
  mask:'M429 702 Q454 697 465 709 L473 722 Q483 723 489 738 L496 749 L495 753 L497 757 L493 757 L477 739 L471 733 Q458 738 449 725 L457 723 Q456 715 450 713 Z'},
 {name:'bank',box:[138,1210,217,156],o:[271,1327],L:[261,1321,224,1320,145,1329],R:[279,1322,292,1264,347,1217],tail:[272,1350],z:.37,matte:1,
  mask:'M151 1327 Q178 1319 209 1315 Q226 1308 241 1313 Q251 1306 261 1309 Q269 1274 289 1255 L330 1234 Q339 1233 336 1243 L333 1256 L310 1281 L293 1324 Q315 1329 318 1335 L312 1335 L313 1341 L307 1343 L308 1348 L298 1351 L299 1355 Q272 1362 242 1351 L260 1337 L237 1333 L219 1337 L203 1334 L205 1337 L191 1334 L183 1339 L158 1334 L157 1333 Z'},
 {name:'soar',box:[1010,1453,192,64],o:[1099,1480],L:[1082,1476,1054,1474,1018,1509],R:[1111,1472,1139,1464,1196,1493],tail:[1113,1498],z:.24,matte:1,
  mask:'M1018 1513 Q1016 1499 1037 1483 Q1045 1465 1063 1466 L1082 1468 Q1080 1455 1088 1458 Q1106 1467 1116 1464 Q1134 1457 1148 1462 Q1173 1474 1196 1492 L1193 1492 L1173 1487 L1155 1484 L1121 1481 L1116 1487 L1133 1497 L1122 1499 L1120 1502 L1105 1500 L1080 1488 L1089 1484 Q1067 1486 1058 1496 L1040 1501 L1048 1489 Q1037 1491 1031 1502 L1026 1502 L1025 1512 Z'},
 {name:'climb',box:[119,1037,210,123],o:[246,1138],L:[234,1131,199,1122,126,1121],R:[249,1127,271,1093,325,1043],tail:[219,1139],z:.42,matte:1,
  mask:'M126 1120 Q151 1124 173 1119 Q200 1115 212 1121 L231 1127 L238 1126 Q251 1115 260 1092 L288 1073 Q305 1065 312 1062 Q314 1063 308 1071 Q304 1081 276 1108 L274 1111 L259 1133 Q270 1136 270 1146 Q251 1159 232 1147 L219 1141 L206 1140 L229 1136 Q205 1125 179 1126 Q142 1127 126 1120'},
 {name:'sweep',box:[515,1209,151,79],o:[599,1246],L:[594,1239,577,1222,520,1217],R:[605,1241,635,1244,660,1282],tail:[618,1255],z:.42,
  mask:'M521 1217 Q550 1210 575 1217 Q590 1221 600 1233 L626 1238 Q657 1243 660 1282 L652 1281 L644 1268 L647 1270 Q638 1250 614 1246 L623 1256 Q603 1266 571 1242 L574 1239 L586 1237 Q577 1218 521 1219 Z'},
 {name:'arch',box:[642,972,119,50],o:[704,997],L:[701,995,691,985,648,981],R:[708,997,724,998,755,1017],tail:[711,1004],z:.35,
  mask:'M648 981 Q688 975 699 986 L709 994 L722 995 Q739 1000 755 1017 Q735 1004 710 998 L718 1006 L700 1003 L697 1006 L699 1000 Q687 1000 697 995 Q694 980 648 982 Z'},
 {name:'cross',box:[300,588,74,27],o:[341,603],L:[337,600,328,596,303,594],R:[344,600,353,600,368,607],tail:[331,604],z:.34,
  mask:'M303 594 Q331 591 342 599 Q352 595 368 607 L354 602 Q344 601 350 609 L341 610 L330 605 L336 603 Q325 595 303 595 Z'},
 {name:'gale',box:[565,553,104,50],o:[610,591],L:[605,587,596,569,570,558],R:[613,589,625,582,663,585],tail:[599,590],z:.24,
  mask:'M569 558 Q601 564 611 583 Q632 576 663 586 Q620 580 616 594 L614 598 Q609 600 607 595 L596 591 L598 583 Q597 569 569 559 Z'},
 {name:'sun',box:[1013,1129,245,106],o:[1166,1207],L:[1159,1200,1122,1164,1018,1132],R:[1180,1206,1219,1210,1257,1229],tail:[1128,1215],z:.44,
  mask:'M1018 1132 Q1044 1142 1095 1155 Q1145 1170 1162 1195 L1187 1198 Q1194 1203 1208 1203 Q1229 1208 1257 1230 L1254 1230 Q1229 1214 1208 1214 L1190 1213 L1196 1229 L1187 1225 Q1175 1233 1148 1223 Q1132 1220 1108 1201 Q1123 1206 1143 1203 Q1125 1173 1096 1162 Q1067 1155 1018 1132 Z'}
];
function makeMatte(source,b){
 const [x,y,w,h]=b.box,c=target(w,h),g=c.getContext('2d',{willReadFrequently:true});
 g.drawImage(source,x,y,w,h,0,0,w,h);
 const pic=g.getImageData(0,0,w,h),d=pic.data;
 g.clearRect(0,0,w,h);g.translate(-x,-y);g.fillStyle='#fff';g.fill(new Path2D(b.mask));
 const mask=g.getImageData(0,0,w,h).data;
 for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
   const k=4*(j*w+i),a=(4*mask[k+3]+mask[k-1]+mask[k+7]+mask[k+3-w*4]+mask[k+3+w*4])/2040;
   let cover=a;
   if(b.matte)cover*=smooth(11,46,d[k+1]);
   if(b.name==='dive')cover*=smooth(29,77,d[k+1]);
   if(b.name==='soar'&&d[k+1]>d[k+2]-3){const gray=(d[k]+d[k+1]*2+d[k+2])/4; d[k]=gray*.924;d[k+1]=gray*.981;d[k+2]=gray*1.064;}
   if(b.name==='sun'){
     if(i<91)cover*=smooth(113,209,d[k+2]);
     const v=d[k]*.22+d[k+1]*.63+d[k+2]*.15;
     if(d[k+1]>d[k+2]+4){d[k]=v*.971;d[k+1]=v*.998;d[k+2]=v*1.02;}
   }
   d[k+3]=255*cover;
   for(let m=0;m<3;m++)d[k+m]=d[k+m]*cover;
 }
 for(let i=0;i<w;i++)for(let m=0;m<4;m++)d[i*4+m]=d[((h-1)*w+i)*4+m]=0;
 for(let j=0;j<h;j++)for(let m=0;m<4;m++)d[(j*w)*4+m]=d[(j*w+w-1)*4+m]=0;
 c.width=c.height=1;return pic;
}
const birdVS=`#version 300 es
precision highp float;
layout(location=0) in vec2 p0;
layout(location=1) in vec2 uv;
layout(location=2) in vec2 shoulder;
layout(location=3) in vec2 wrist;
layout(location=4) in vec4 rig;
uniform vec4 uPose;
uniform vec4 uFlight;
uniform vec4 uWing;
out vec2 texCoord;
out float light;
vec3 swing(vec3 v,vec3 a,float theta){
 float c=cos(theta),s=sin(theta);
 return v*c+cross(a,v)*s+a*dot(a,v)*(1.-c);
}
void main(){
 float side=rig.x,amount=rig.y,hand=rig.z,tail=rig.w;
 float tilt=uWing.w;
 vec3 p=vec3(p0,(p0.x-shoulder.x)*tilt*amount+tail*4.);
 vec3 S=vec3(shoulder,0.),W=vec3(wrist,(wrist.x-shoulder.x)*tilt);
 vec3 axis=normalize(vec3(-tilt,0.,1.))*side;
 float a=amount*(uWing.x+side*uWing.z);
 p=W+swing(p-W,axis,hand*uWing.y);
 p=S+swing(p-S,axis,a);
 p.y+=tail*uWing.z*8.;
 p=swing(p,vec3(0,1,0),uFlight.y);
 p=swing(p,vec3(0,0,1),uFlight.x);
 p.xy*=1.+p.z*uFlight.w;
 vec2 at=uPose.xy+p.xy*uPose.zw;
 gl_Position=vec4(at*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
 texCoord=uv;
 light=uFlight.z*(1.-.09*sin(a)*amount-.065*sin(uWing.y)*hand);
}`;
const birdFS=`#version 300 es
precision highp float;
uniform sampler2D uBird;
in vec2 texCoord;
in float light;
out vec4 outColor;
void main(){
 vec4 b=texture(uBird,texCoord);
 outColor=vec4(min(b.rgb*light,vec3(b.a)),b.a);
}`;
function rigBird(gl,source,b){
 const texture=tex(gl,2,makeMatte(source,b),true);
 const [x,y,w,h]=b.box,[cx,cy]=b.o;
 const nx=Math.max(15,Math.ceil(w/3)),ny=Math.max(9,Math.ceil(h/3));
 const data=[],faces=[];
 for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
   const u=i/nx,v=j/ny,px=x+u*w,py=y+v*h;
   function weight(a){
     const dx=a[4]-a[0],dy=a[5]-a[1],r=Math.hypot(dx,dy);
     const dot=((px-a[0])*dx+(py-a[1])*dy)/(r*r);
     const dist=Math.abs((px-a[0])*dy-(py-a[1])*dx)/r;
     const qx=a[4]-a[2],qy=a[5]-a[3],sq=qx*qx+qy*qy;
     const hand=((px-a[2])*qx+(py-a[3])*qy)/sq;
     return [smooth(-.021,.21,dot)*(1-smooth(.23,.45,dist/r)),smooth(-.08,.28,hand)];
   }
   const l=weight(b.L),r=weight(b.R),side=l[0]>r[0]?-1:1,k=side<0?l:r,a=side<0?b.L:b.R;
   const tail=(1-smooth(.03,.2,Math.hypot(px-b.tail[0],py-b.tail[1])/w))*(1-k[0]);
   data.push(px-cx,py-cy,u,v,a[0]-cx,a[1]-cy,a[2]-cx,a[3]-cy,side,k[0],k[0]*k[1],tail);
   if(i<nx&&j<ny){const off=j*(nx+1)+i;faces.push(off,off+1,off+nx+2,off,off+nx+2,off+nx+1)}
 }
 const vao=gl.createVertexArray();gl.bindVertexArray(vao);
 const vb=gl.createBuffer(),ib=gl.createBuffer();
 gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(faces),gl.STATIC_DRAW);
 for(let i=0;i<5;i++){gl.vertexAttribPointer(i,i===4?4:2,gl.FLOAT,false,48,i*8);gl.enableVertexAttribArray(i)}
 gl.bindVertexArray(null);return {texture,vao,vb,ib,n:faces.length};
}
// Each passage follows a separate updraft. The whole trajectory closes in
// 20 s; the off-screen gap leaves enough room for the entire raised wing.
const passages=[
 [7,0.178,0.159,0.031,1,0.05121,4.88841,0.14,1],
 [6,0.83002,0.1,0.035,-1,0.06745,3.16693,0.1,1],
 [8,0.36614,0.1286,0.039,1,0.07543,-0.43624,-0.19,1],
 [3,-0.036,0.91,0.034,-1,0.04595,4.11968,-0.11,1],
 [7,0.265,0.689,0.030,1,0.05814,3.88812,-0.18,1],
 [5,0.61499,0.91,0.044,-1,0.04539,-0.99498,-0.36,1],
 [4,0.90399,0.48536,0.049,1,0.06734,3.81415,-0.13,1],
 [7,0.73225,0.70244,0.042,-1,0.05571,6.74917,-0.18,1],
 [8,0.118,0.409,0.044,-1,0.057,1.691,0.24,1],
 [1,0.42462,0.56814,0.065,1,0.06892,6.04801,-0.11,1],
 [6,0.65721,0.6203,0.084,1,0.10722,2.05229,-0.32,1],
 [3,0.61015,0.1,0.093,-1,0.05446,7.23164,0.22,1],
 [4,0.135,0.86,0.117,1,0.066,2.1,-0.09,2],
 [9,0.8,0.54,0.145,1,0.095,5.4,0.02,2],
 [0,0.326,0.335,0.176,1,0.102,2.6,-0.12,2],
 [2,-0.13496,0.80916,0.171,-1,0.16053,-0.80043,0.21,2],
 [5,1.2711,0.27627,0.155,-1,0.13916,5.2383,0.18,2]
];
function buildBirds(gl,src){
 const p=program(gl,birdVS,birdFS),portraits=feathers.map(b=>rigBird(gl,src,b));
 const U=['uPose','uFlight','uWing','uBird'].map(n=>gl.getUniformLocation(p,n));
 gl.useProgram(p);gl.uniform1i(U[3],2);
 function draw(w,h,u,x,y,depth,wind,taps){
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(p);gl.activeTexture(gl.TEXTURE2);
  const v=u-.75*TAU/20;
  for(let i=0;i<passages.length;i++){
   const [id,xx,yy,span,dir,amp,ph,angle,crossings]=passages[i],b=feathers[id],art=portraits[id];
   const z=Math.min(1.3,span*5.75),margin=span*.94+.028,interval=1+2*margin;
   const travel=v*crossings,gate=fract((xx+margin)/interval+dir*(travel+.082*(S(v*2+ph)-S(ph)))/TAU);
   let px=gate*interval-margin+.025*x*z*depth;
   let py=yy+amp*(.77*(S(travel+ph)-S(ph))+.33*(C(2*travel+ph)-C(ph)))+.034*y*z*depth;
   if(px<-.91*span||px>1+.91*span)continue;
   let alarm=0;
   for(const tap of taps){
    if(tap.age<0||tap.age>2.7)continue;
    const dx=px-tap.x,dy=(py-tap.y)*h/w,dist=Math.hypot(dx,dy),k=S(PI*tap.age/2.7)*Math.exp(-6.8*dist);
    px+=.042*k*dx/Math.max(.01,dist);py-=.129*k;alarm=Math.max(alarm,k)
   }
   const cycle=(31+(i*7)%14)*v+ph*4.76+.52*S(3*v+ph);
   const effort=.07+.69*smooth(.39,.88,S((3+i%3)*v+ph*4.32+.37*S(3*v+ph)))+.31*alarm;
   const beat=(.36*S(cycle)+.041*S(2*cycle-.4))*effort;
   const lift=(.26*S(cycle-.85)+.019*C(2*cycle))*effort;
   const lean=angle+.175*(S(travel+1.2*ph)-S(1.2*ph))+.075*S(3*v+ph)+.018*S(cycle)*effort;
   const yaw=.205*S(travel-2*ph)+.068*S(2*v+ph);
   const scale=span*Math.min(w,1.95*h)*(1+.114*S(travel+ph*.84))/b.box[2];
   const flip=([2,3,5].includes(id)?-1:1)*dir;
   const light=.93+.058*C(travel+ph)+.018*z;
   py+=.023*span*effort*S(cycle+.8);
   gl.bindTexture(gl.TEXTURE_2D,art.texture);gl.bindVertexArray(art.vao);
   gl.uniform4f(U[0],px,py,scale*flip/w,scale/h);
   gl.uniform4f(U[1],lean,yaw,light,.025/b.box[2]);
   gl.uniform4f(U[2],beat+.024*S(4*v+ph),lift+.041*C(4*v+ph),.039*S(travel+ph)*wind,b.z);
   gl.drawElements(gl.TRIANGLES,art.n,gl.UNSIGNED_SHORT,0);
  }
  gl.bindVertexArray(null);gl.disable(gl.BLEND);
 }
 return {draw,free(){for(const a of portraits){gl.deleteTexture(a.texture);gl.deleteVertexArray(a.vao);gl.deleteBuffer(a.vb);gl.deleteBuffer(a.ib)}gl.deleteProgram(p)}};
}

(window.TideCloseScenes ||= {}).gulls=function(canvas){
 const gl=canvas.getContext('webgl2',{alpha:false,depth:false,stencil:false,antialias:false,preserveDrawingBuffer:true});
 if(!gl)throw new Error('The Atlantic scene requires WebGL 2.');
 const base=program(gl,scenicVS,scenicFS),asset=photoPlate(window.TideAssets.gulls);
 const textures=[tex(gl,0,asset.frame),tex(gl,1,asset.near)];
 const L=n=>gl.getUniformLocation(base,n);
 gl.useProgram(base);gl.uniform1i(L('uPlate'),0);gl.uniform1i(L('uTurf'),1);
 const U=['uFrame','uWeather','uCrop','uRing[0]'].map(L);
 const birds=buildBirds(gl,asset.source);asset.source.width=asset.source.height=1;asset.frame=asset.near=asset.source=null;
 const rings=new Float32Array(12);
 return {render({t=.75,x=0,y=0,depth=1,taps=[],wind=1}={}){
   const w=canvas.width,h=canvas.height;if(!w||!h)return;
   const u=TAU*fract(t/20),rate=clamp(wind,.1,2),dx=clamp(x,-1,1),dy=clamp(y,-1,1),z=clamp(depth,0,2);
   const cw=Math.min(1184,666*w/h),ch=Math.min(666,1184*h/w);
   gl.bindVertexArray(null);gl.viewport(0,0,w,h);gl.disable(gl.BLEND);gl.useProgram(base);
   gl.uniform4f(U[0],w,h,u,rate);gl.uniform4f(U[1],dx,dy,z,0);
   gl.uniform4f(U[2],642-.5*cw,664-.5*ch,cw,ch);
   rings.fill(0);
   for(let i=0;i<Math.min(4,taps.length);i++){const k=taps[taps.length-i-1];rings.set([k.x,k.y,k.age],i*3)}
   gl.uniform3fv(U[3],rings);gl.drawArrays(gl.TRIANGLES,0,3);
   birds.draw(w,h,u,dx,dy,z,rate,taps);
 },dispose(){
   birds.free();for(const q of textures)gl.deleteTexture(q);gl.deleteProgram(base);
 }};
};
})();




;
/* A cold evening on the embankment. All plates and snow profiles are
   sampled locally from the single photograph supplied by the host. */
;(()=>{
'use strict';
const scenes=window.TideCloseScenes=window.TideCloseScenes||{};
const {max,min,round,floor,abs,sqrt,hypot}=Math;
const clamp=(x,a=0,b=1)=>max(a,min(b,x));
function smooth(a,b,x){const u=clamp((x-a)/(b-a));return u*u*(3-2*u)}
const byte=x=>clamp(round(x),0,255);
function rng(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function extract(src){
  // Inner photograph only, excluding both viewer bars, the clock, icons,
  // credits, scrubber and the two narrow gutters on the original capture.
  const c=canvas(1132,2316),g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(src,76,116,1132,2316,0,0,1132,2316);
  const p=g.getImageData(0,0,1132,2316).data;
  c.width=c.height=1;return p;
}
const idx=(x,y)=>((y-116)*1132+(x-76))*4;
function crop(p,x,y,w,h){
  const d=new Uint8Array(w*h*4);
  for(let i=0;i<h;i++)d.set(p.subarray(idx(x,i+y),idx(x,i+y)+w*4),i*w*4);
  return d;
}
// Integral averages exclude luminous moving snow, with a wider footprint
// over empty sky. Glass and metal are kept out of the atmospheric estimate.
function boxTable(rgba,w,h,mask){
  const stride=w+1,s=new Float64Array((h+1)*stride*4);
  let i=0;
  for(let y=0;y<h;y++){
    let r=0,g=0,b=0,n=0;
    for(let x=0;x<w;x++,i+=4){
      const wt=mask(i,x,y);
      r+=rgba[i]*wt;g+=rgba[i+1]*wt;b+=rgba[i+2]*wt;n+=wt;
      const k=((y+1)*stride+x+1)*4;
      s[k]=s[k-stride*4]+r;s[k+1]=s[k+1-stride*4]+g;
      s[k+2]=s[k+2-stride*4]+b;s[k+3]=s[k+3-stride*4]+n;
    }
  }
  return (x,y,dx,dy,a)=>{
    const u=max(0,x-dx),v=max(0,y-dy),e=min(w,x+dx+1),f=min(h,y+dy+1);
    let l=(v*stride+u)*4,m=(v*stride+e)*4,r=(f*stride+u)*4,b=(f*stride+e)*4;
    const count=s[b+3]-s[m+3]-s[r+3]+s[l+3];
    if(count<.1)return false;
    for(let c=0;c<3;c++)a[c]=(s[b+c]-s[m+c]-s[r+c]+s[l+c])/count;
    return true;
  };
}
function skyline(p){
  // An uninterrupted, undistorted exposure from the opposite bank to the ice.
  const w=1058,h=768,src=crop(p,76,916,w,h),a=[0,0,0];
  const hist=boxTable(src,w,331,(i,x,y)=>{
    const l=src[i]*.5+src[i+1]*.5;
    return (1-smooth(54+5*y/330,65+7*y/330,l))*(1-smooth(100,120,src[i+2]));
  });
  for(let y=0;y<333;y++)for(let x=0;x<w;x++){
    const k=4*(y*w+x),f=1-smooth(327,333,y);
    if(!hist(x,min(330,y),11,8,a))continue;
    for(let c=0;c<3;c++)src[k+c]=byte(a[c]*f+src[k+c]*(1-f));
  }
  // A short lens falloff acts in linear light, retaining luminous windows
  // without the hard edges caused by enlargement of the compressed still.
  const blurred=new Uint8Array(src.length);
  const radius=[1,4,7,4,1];
  for(let y=322;y<619;y++)for(let x=0;x<w;x++){
    const k=(y*w+x)*4;
    for(let j=0;j<3;j++){
      let light=0;
      for(let u=-2;u<=2;u++){const v=src[(y*w+clamp(x+u,0,w-1))*4+j];light+=v*v*radius[u+2]}
      blurred[k+j]=byte(sqrt(light/17));
    }
  }
  for(let y=326;y<615;y++)for(let x=0;x<w;x++){
    const k=(y*w+x)*4,fade=.82*(1-smooth(505,610,y))*smooth(326,340,y);
    for(let j=0;j<3;j++){
      let light=0;
      for(let u=-2;u<=2;u++){const v=blurred[k+u*w*4+j];light+=v*v*radius[u+2]}
      src[k+j]=byte(src[k+j]*(1-fade)+sqrt(light/17)*fade);
    }
  }
  return [src,w,h];
}
function fixture(p){
  const L=518,T=210,w=690,h=746,src=crop(p,L,T,w,h),out=new Uint8Array(src.length);
  const c=canvas(w,h),g=c.getContext('2d',{willReadFrequently:true});g.translate(-L,-T);
  // A small overscan around the real snow cap preserves its uneven silhouette.
  const shape=new Path2D('M874 402 Q884 383 892 360 Q902 340 930 350 L958 359 L976 361 L1001 370 L1022 379 L1045 392 L1064 399 L1086 410 L1104 415 L1126 425 L1147 437 L1167 445 L1188 454 Q1203 458 1203 486 L1199 517 L1195.7 956 L1137.5 956 L1139.8 517 L1106 502 L1075 491 L1032 475 L1017 480 L967 461 L925 440 L894 426 Z');
  g.fillStyle='#fff';g.fill(shape);
  const mat=g.getImageData(0,0,w,h).data;c.width=c.height=1;
  // Suppress the bright, in-flight flecks before separating the photographed
  // light field. Two local averages keep the warm colour of the actual lamp.
  const m0=boxTable(src,w,h,(i,x,y)=>mat[i+3]>.5?0:1);
  const v=[0,0,0],m1=boxTable(src,w,h,(i,x,y)=>{
    if(mat[i+3])return 0;
    if(!m0(x,y,6,6,v))return 1;
    const excess=(src[i]+src[i+1]-v[0]-v[1])*.5;
    return 1-.992*smooth(1,22,excess);
  });
  const a=[0,0,0],b=[0,0,0],o=[0,0,0];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const xx=x+L,yy=y+T,k=(y*w+x)*4;
    const dx=xx-962,dy=yy-428;
    const u=dx*.916+dy*.401,v=dy*.916-dx*.401;
    const dist=hypot(max(0,abs(u)-51),v*.95);
    let body=mat[k+3]/255;
    // The exterior of the pole is almost vertical. Preserve the natural
    // rounding and the warm strip reflected in its satin-painted surface.
    if(xx>1075&&yy<517){
      const cap=smooth(-48,-23,src[k]-src[k+2]);
      body*=1.-(1.-cap)*smooth(1075,1125,xx);
    }
    if(yy>523)body=smooth(1138.8-(yy-523)*.003,1140.6-(yy-523)*.003,xx)*
      (1-smooth(1197.35-(yy-523)*.0037,1199.15-(yy-523)*.0037,xx));
    for(let j=0;j<3;j++)o[j]=src[k+j];
    // Estimate the surface along the grain of the painted arm or shaft.
    // A trimmed profile rejects isolated airborne glints in the capture.
    if(body>.001&&xx>1026&&(yy>513||xx<1181)){
      const vertical=yy>513&&xx>1136;
      const line=[];
      for(let n=-4;n<=4;n++){
        const ex=vertical?xx:clamp(xx+n*3,76,1207);
        const ey=vertical?yy+n*3:round(yy+n*1.29);
        const k0=idx(ex,ey);line.push([p[k0]+p[k0+1]+.3*p[k0+2],k0]);
      }
      line.sort((a,b)=>a[0]-b[0]);
      const input=o[0]+o[1]+.3*o[2],target=.5*(line[3][0]+line[4][0]);
      const blend=vertical?(.18+.82*smooth(6,38,input-target)):smooth(14,65,input-target)*smooth(1026,1050,xx)*(1-smooth(1165,1181,xx));
      for(let j=0;j<3;j++){
        const d=(p[line[3][1]+j]+p[line[4][1]+j])*.5;
        o[j]+=(d-o[j])*blend;
      }
    }
    // Leave both white emitters, snow on the arm and all glass as exposed.
    const lens=1-smooth(33,54,dist),opaque=max(body,lens);
    if(opaque>.999){
      out[k]=o[0];out[k+1]=o[1];out[k+2]=o[2];out[k+3]=255;continue;
    }
    if(!m1(x,y,6,6,a))for(let j=0;j<3;j++)a[j]=src[k+j];
    if(!m1(x,y,16,16,b))for(let j=0;j<3;j++)b[j]=a[j];
    const broad=smooth(22,105,dist);
    const mask=smooth(218,318,yy)*(1-smooth(675,871,yy))*smooth(542,735,xx)*(1-smooth(1180,1207,xx));
    const skyR=38.5,skyG=50,skyB=99.8;
    const r=(a[0]+(b[0]-a[0])*broad),gr=a[1]+(b[1]-a[1])*broad,bl=a[2]+(b[2]-a[2])*broad;
    const glow=mask*smooth(1,8,r-skyR);
    const softAlpha=clamp((r-skyR)/180)*glow;
    const opacity=opaque+(1-opaque)*softAlpha;
    const value=(val,base)=>max(0,(val-base)*glow+softAlpha*base);
    out[k]=byte(opaque*o[0]+(1-opaque)*value(r,skyR));
    out[k+1]=byte(opaque*o[1]+(1-opaque)*value(gr,skyG));
    out[k+2]=byte(opaque*o[2]+(1-opaque)*value(bl,skyB));
    out[k+3]=byte(opacity*255);
  }
  return [out,w,h];
}
function handrail(p){
  const L=430,T=1600,w=778,h=554,src=crop(p,L,T,w,h);
  // Follow the individual grain contours along the edge of the real snow.
  // There is no reflection, duplicated post, perspective warp or return rail.
  const tops=new Float32Array(w);let last=1935;
  for(let x=0;x<w;x++){
    const xx=x+L,estimate=xx<1150?2109-.401*xx:1626+.23*(xx-1150);
    let found=last;
    for(let y=max(T,round(estimate)-66);y<min(2152,estimate+65);y++){
      const k=idx(xx,y);
      if(p[k]>111&&p[k+1]>101&&p[k]-p[k+2]>9&&p[k+1132*8]>130){
        const m=k-1132*4,val=p[k]+p[k+1],prior=p[m]+p[m+1];
        found=y-1+clamp((247-prior)/max(1,val-prior));break;
      }
    }
    if(xx>1194)found=max(found,1645.-.18*(xx-1194));
    if(abs(found-last)>18&&x>0)found=last;
    tops[x]=last=found;
  }
  for(let x=0;x<w;x++){
    const h0=tops[x];
    let gate=0,weight=0;
    for(let z=-3;z<=3;z++){
      const d=tops[clamp(x+z,0,w-1)],a=(4-abs(z))*(1-smooth(3.,9.,abs(h0-d)));
      gate+=a*d;weight+=a;
    }
    gate=gate/weight+.53;
    // True subpixel coverage of the snow crest, with the photographed
    // foreground colour just below it extended into its transparent rim.
    const k0=(clamp(Math.ceil(max(h0,gate))+1-T,0,h-1)*w+x)*4;
    for(let y=0;y<=min(h-1,Math.ceil(gate-T+3));y++){
      const k=4*(y*w+x),v=smooth(-1.52,1.58,y+T-gate);
      const m=1-smooth(0,2.5,y+T-gate);
      for(let j=0;j<3;j++)src[k+j]=byte((src[k+j]*(1-m)+src[k0+j]*m)*v);
      src[k+3]=byte(v*255);
    }
  }
  return [src,w,h];
}
function snowProfiles(p){
  // Uneven ice edges, streaks and three out-of-focus flakes from the photograph.
  const cuts=[
    [918,775,26,16],[1016,813,24,16],[1044,1066,18,16],[918,1006,17,12],
    [735,965,22,14],[972,296,16,12],[945,258,19,14],[744,870,14,12],
    [904,709,18,13],[935,644,18,14],[822,666,17,13],[956,953,18,12],
    [642,796,27,18],[567,912,33,21],[996,1050,29,17],[883,867,27,17],
    [265,956,83,59],[348,205,80,49],[778,372,47,36],[402,658,37,22]
  ];
  const side=48,w=side*5,h=side*4,d=new Uint8Array(w*h);
  for(let a=0;a<cuts.length;a++){
    const [cx,cy,sx,sy]=cuts[a];
    const grey=(x,y)=>{const i=idx(x,y);return .46*p[i]+.46*p[i+1]+.08*p[i+2]};
    const low=[];
    for(let i=-4;i<=4;i++)for(const sign of [-1,1]){
      low.push(grey(round(cx+sx*i/8),round(cy+sy*.48*sign)));
      low.push(grey(round(cx+sx*.48*sign),round(cy+sy*i/8)));
    }
    low.sort((a,b)=>a-b);
    const black=low[17]+1;
    let peak=0;
    for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++)peak=max(peak,grey(cx+x,cy+y)-black);
    for(let j=0;j<side;j++)for(let i=0;i<side;i++){
      const u=(i+.5)/side-.5,v=(j+.5)/side-.5;
      const x=cx+u*sx,y=cy+v*sy,ix=floor(x),iy=floor(y),fx=x-ix,fy=y-iy;
      const k=(grey(ix,iy)*(1-fx)+grey(ix+1,iy)*fx)*(1-fy)+(grey(ix,iy+1)*(1-fx)+grey(ix+1,iy+1)*fx)*fy;
      const a0=clamp((k-black)/max(peak,13));
      const edge=1-smooth(.28,.49,hypot(.92*u,v));
      d[(floor(a/5)*side+j)*w+a%5*side+i]=byte(255*a0*edge);
    }
  }
  return [d,w,h];
}
const common=`
uniform vec2 viewport,origin,mouse;
uniform float scale,wave,wind;
uniform vec3 touches[4];
uniform sampler2D bank,luminaire,rail;
vec2 street(vec2 p){
  return vec2(962.,428.)+(p-vec2(1457.,202.)+mouse*vec2(11.,6.5))/1.575;
}
vec2 fence(vec2 p){
  return vec2(1161.,1630.)+(p-vec2(1833.,827.)+mouse*vec2(13.,8.))/2.21;
}
vec4 lampPixel(vec2 p){
  vec2 uv=(street(p)-vec2(518.,210.))/vec2(690.,746.);
  if(uv.x<=0.||uv.x>=1.||uv.y<=0.||uv.y>=1.)return vec4(0.);
  return texture(luminaire,uv);
}
vec4 railPixel(vec2 p){
  vec2 uv=(fence(p)-vec2(430.,1600.))/vec2(778.,554.);
  if(uv.x<=0.||uv.y<=0.)return vec4(0.);
  return texture(rail,uv);
}
`;
const sceneryVS=`#version 300 es
void main(){
  vec2 x=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(x,0.,1.);
}`;
const sceneryFS=`#version 300 es
precision highp float;
`+common+`
out vec4 color;
void main(){
  vec2 p=(vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y)-origin)/scale;
  // One edge-to-edge, isotropic exposure of the entire river bend.
  vec2 c=vec2(615.,1253.)+(p-vec2(960.,401.)+mouse*vec2(2.8,1.7))/1.889;
  vec2 uv=(c-vec2(76.,916.))/vec2(1058.,768.);
  vec3 base=texture(bank,uv).rgb;
  if(c.y>1485.&&c.y<1640.&&c.x>380.){
    // Thin wavelets refract light only in the channel of open water.
    // Ice and the far-bank street do not wobble with the reflections.
    float left=503.-(c.y-1499.)*.95;
    float right=971.-max(c.y-1547.,0.)*2.1;
    float cover=smoothstep(1493.,1516.,c.y-.024*(c.x-700.))*
       (1.-smoothstep(1580.,1625.,c.y+.066*(c.x-684.)))*
       smoothstep(left,left+50.,c.x)*(1.-smoothstep(right-32.,right+27.,c.x));
    float j=c.y-1490.,u=c.x;
    float b=sin(.28*j+.032*u+wave*3.)+.46*sin(.89*j-.027*u-wave*6.);
    float h=sin(.73*j+.034*u+wave*5.+.42*b)+.51*sin(1.74*j-.037*u+wave*9.);
    float v=sin(1.32*j-.013*u-wave*7.+.45*b)+.50*cos(.47*j+.065*u+wave*4.);
    vec2 off=vec2(.47*b+.31*h,.32*v+.14*h)*(.74+.28*wind);
    for(int m=0;m<4;m++){
      vec3 q=touches[m];
      if(q.z<0.)break;
      vec2 z=(p-q.xy)*vec2(.58,2.36);
      float r=length(z);
      float f=sin(.24*r-q.z*27.)*exp(-.00049*pow(abs(r-q.z*97.),2.))*q.z*exp(-q.z*1.98);
      off+=f*vec2(2.,10.);
    }
    vec3 ref=texture(bank,uv+off*cover/vec2(1058.,768.)).rgb;
    base=mix(base,ref,cover);
    base*=1.+.024*cover*(.6*v+.4*b)*smoothstep(.18,.55,base.r);
  }
  // Blue-hour exposure. Keep the warm, overexposed windows and the cool ice.
  float sky=1.-smoothstep(1170.,1250.,c.y);
  float edge=clamp(length((p-vec2(1035.,475.))/vec2(1470.,1200.)),0.,1.);
  base*=mix(vec3(.72,.79,.98),vec3(1.),smoothstep(-15.,430.,p.y)*.97);
  base*=1.-(.145+.06*sky)*edge*edge;
  base=base*vec3(.962,1.002,1.035);
  vec4 lum=lampPixel(p);
  float amber=smoothstep(.50,.99,lum.r)*(1.-smoothstep(.50,.97,lum.b));
  lum.rgb*=mix(vec3(1.),vec3(1.015,.972,1.018),amber);
  base=base*(1.-lum.a)+lum.rgb;
  vec4 post=railPixel(p);
  base=base*(1.-post.a)+post.rgb*vec3(.973,.951,.94);
  // The film texture stays well under one display code value.
  float dith=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  color=vec4(base+dith*(.76/255.),1.);
}
`;
const flakesVS=`#version 300 es
precision highp float;
`+common+`
layout(location=0) in vec4 track;
layout(location=1) in vec4 size;
layout(location=2) in vec4 optics;
layout(location=3) in vec4 gust;
out vec2 at;
out vec4 col;
const float PI2=6.283185307179586;
void main(){
  float z=track.y;
  float phi=track.z;
  bool cone=optics.w>.5;
  float cycle=fract(track.x+wave*track.w/PI2);
  float span=1255.+size.w*272.;
  float y=span*cycle-84.-size.w*144.;
  float shear=.71+.48*optics.z;
  // Each depth has a different phase delay. A broad crosswind is followed
  // by smaller station-side curls. All harmonics have an integer period.
  float groundX=optics.x;
  float wind0=wave*2.+groundX*.0013-z*.91;
  float t1=wave*3.+phi+z*1.23;
  float t2=wave*(4.+floor(4.*gust.z))+.57*phi;
  float drift=(.28+z*.91)*wind*(89.*sin(wave+1.33-z)+
   51.*sin(wind0-.30)+23.*sin(3.*wave+.006*y+groundX*.0016-.75*z));
  float curl=(9.+12.*z)*sin(t1+.0026*y)+(6.+5.*z)*sin(t2+.0041*y);
  float x=groundX-(cycle-.5)*span*shear*(.36+.52*wind)+drift+curl;
  float bound=cone?1655.:2330.;
  x=mod(x-(cone?515.:-205.),bound)+(cone?515.:-205.);
  y+=sin(t1*2.+.007*x)*(3.2+9.*z)+cos(t2+.0017*x)*(4.3+3.*z);
  vec2 p=vec2(x,y)-mouse*vec2(1.,.62)*(4.+38.*z*z);
  for(int k=0;k<4;k++){
    vec3 d=touches[k];if(d.z<0.)break;
    vec2 q=p-d.xy;
    float f=d.z*exp(-2.55*d.z)*exp(-dot(q,q)/(27000.+d.z*8800.))*(1.+3.*z);
    p+=f*vec2(.65*q.x-.88*q.y,.8*q.y+.58*q.x-66.);
  }
  vec2 l=p-vec2(1457.,202.)+mouse*vec2(11.,6.5);
  float h=max(l.y,0.);
  float rx=(l.x+.39*l.y+15.)/(189.+.38*h);
  float ry=(l.y-112.)/(l.y<90.?274.:465.);
  float outside=exp(-rx*rx-ry*ry);
  float core=exp(-pow(abs((l.x+.42*l.y+16.)/(143.+.24*h)),2.)
             -pow(abs((l.y-44.)/214.),2.));
  float field=outside*.71+core*.78;
  if(cone)field*=smoothstep(538.,817.,p.x);
  float energy=(.76+.24*pow(abs(sin(t2+gust.w)),2.));
  float a=optics.y*energy;
  if(cone)a*=min(1.32,field*1.65);
  else a*=(.42+.65*min(1.,field));
  if(!cone&&z>.91)a*=.76;
  if(p.y>451.)a*=1.-.20*smoothstep(460.,875.,p.y);
  // A particle behind the post or the snow bank never shines through it.
  if(a>.012&&z<.72){
    if(p.x>1110.)a*=1.-smoothstep(.5,.98,lampPixel(p).a)*(1.-smoothstep(.41,.54,z));
    if(p.y>610.)a*=1.-smoothstep(.25,.88,railPixel(p).a);
  }
  if(a<.012||p.x< -110.||p.x>2030.||p.y< -100.||p.y>1180.){
    at=vec2(0.);col=vec4(0.);gl_Position=vec4(3.,3.,0.,1.);return;
  }
  float w=size.x*(.92+.11*sin(2.*t1+gust.x));
  float rot=size.y+.125*sin(t2)+.11*cos(t1-.007*y)+.12*(wind-1.);
  float ratio=size.z*(.97+.055*cos(t1*2.));
  float c=cos(rot),s=sin(rot);
  vec2 q=vec2((gl_VertexID&1)==0?0.:1.,gl_VertexID<2?0.:1.);
  vec2 pt=p+mat2(c,s,-s,c)*((q-.5)*vec2(w,w*ratio));
  vec2 screen=(pt*scale+origin)/viewport;
  gl_Position=vec4(screen.x*2.-1.,1.-screen.y*2.,0.,1.);
  float kind=gust.y;
  at=(vec2(mod(kind,5.),floor(kind/5.))+q)/vec2(5.,4.);
  vec3 tone=mix(vec3(.755,.84,1.),vec3(.975,.985,1.),clamp(.42*gust.x+.41*outside,0.,1.));
  tone=mix(tone,vec3(1.,.947,.819),min(1.,core*1.29)*(.63+.35*gust.x));
  col=vec4(tone,min(.97,a));
}`;
const flakesFS=`#version 300 es
precision highp float;
in vec2 at;
in vec4 col;
uniform sampler2D atlas;
out vec4 color;
void main(){
  float v=texture(atlas,at).r;
  color=vec4(col.rgb,v*col.a);
}`;
function makeTracks(){
  const r=rng(498735),data=[];
  const mix=(x,y)=>x+(y-x)*r();
  const box=(lo,hi,n,small,big,alpha0,alpha1,filament)=>{
    for(let i=0;i<n;i++){
      const z=mix(lo,hi),seed=r(),near=z>.920;
      const kind=near?16+floor(r()*4):z>.729?12+floor(r()*4):floor(r()*12);
      let laps=Math.max(1,round((.60+3.20*z+1.38*z*z)*mix(.74,1.36)));
      // Randomised flight lengths break up equal-speed sheets of snow.
      if(filament)laps=max(1,round(mix(1.1,3.2)));
      const tone=mix(alpha0,alpha1)*(.60+.40*seed);
      const w=small+(big-small)*r()**1.48;
      const x=filament?mix(515,2170):mix(-205,2125);
      data.push(r(),z,r()*6.28318530718,laps,
        w,mix(-.44,.32),near?mix(.55,.86):mix(.47,.90),r(),
        x,tone,r(),filament?1:0,
        r(),kind,r(),mix(0,3));
    }
  };
  box(.02,.26,585,3.2,7.8,.18,.45,false);
  box(.22,.55,370,6.8,14.8,.22,.66,false);
  box(.15,.50,3880,6.7,18.8,.35,1.22,true);
  box(.40,.74,1225,11.8,28.5,.48,1.24,true);
  box(.53,.77,192,10.,25.,.26,.68,false);
  box(.75,.91,81,17.,39.,.22,.54,false);
  box(.93,1.,29,39.,106.,.105,.35,false);
  return new Float32Array(data);
}
scenes.winter=canvas=>{
  const source=window.TideAssets?.winter;
  if(!source)throw Error('Winter requires the original photograph.');
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:true});
  if(!gl)throw Error('Winter needs a WebGL 2 surface.');
  let disposed=false;
  const progs=[],textures=[],buffers=[],arrays=[];
  function compile(type,text){
    const shader=gl.createShader(type);gl.shaderSource(shader,text);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  function pipeline(v,f){
    const vs=compile(gl.VERTEX_SHADER,v),fs=compile(gl.FRAGMENT_SHADER,f),p=gl.createProgram();
    gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
    gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    const u={};gl.useProgram(p);
    for(const k of ['viewport','origin','mouse','scale','wave','wind','touches[0]'])u[k]=gl.getUniformLocation(p,k);
    for(const [i,k] of ['bank','luminaire','rail','atlas'].entries())gl.uniform1i(gl.getUniformLocation(p,k),i);
    const a=gl.createVertexArray();gl.bindVertexArray(a);arrays.push(a);progs.push(p);return {p,u,a};
  }
  const main=pipeline(sceneryVS,sceneryFS),snow=pipeline(flakesVS,flakesFS);
  const field=makeTracks(),count=field.length/16,buf=gl.createBuffer();buffers.push(buf);
  gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,field,gl.STATIC_DRAW);
  for(let i=0;i<4;i++){
    gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,64,i*16);
    gl.vertexAttribDivisor(i,1);
  }
  function upload(number,plate,mono=false){
    const [raw,w,h]=plate;
    const tex=gl.createTexture();textures.push(tex);gl.activeTexture(gl.TEXTURE0+number);
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,mono?gl.R8:gl.RGBA8,w,h,0,mono?gl.RED:gl.RGBA,gl.UNSIGNED_BYTE,raw);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mono?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    if(mono)gl.generateMipmap(gl.TEXTURE_2D);
  }
  function prepare(){
    const p=extract(source);
    upload(0,skyline(p));upload(1,fixture(p));upload(2,handrail(p));upload(3,snowProfiles(p),true);
  }
  prepare();
  const tapsBuf=new Float32Array(12);
  function render({t=0,dt=1/60,x=0,y=0,wind=1,depth=1,taps=[]}={}){
    if(disposed)return;
    const w=canvas.width,h=canvas.height;if(w<2||h<2)return;
    const scale=max(w/1920,h/1080),ox=(w-scale*1920)*.921,oy=(h-scale*1080)*.29;
    const mx=clamp(x,-1,1)*clamp(depth,0,1.6),my=clamp(y,-1,1)*clamp(depth,0,1.6);
    const wave=((t%20)+20)%20*Math.PI*.1;
    const force=clamp(wind,.2,1.8);
    tapsBuf.fill(-1);let z=0;
    for(let i=(taps?.length||0)-1;i>=0&&z<12;i--){
      const a=taps[i];if(!a||a.age<0||a.age>=3.6)continue;
      tapsBuf[z++]=(a.x*w-ox)/scale;tapsBuf[z++]=(a.y*h-oy)/scale;tapsBuf[z++]=a.age;
    }
    gl.viewport(0,0,w,h);gl.disable(gl.DEPTH_TEST);gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
    gl.colorMask(true,true,true,true);
    for(let i=0;i<textures.length;i++){
      gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,textures[i]);
    }
    function bind({p,u,a}){
      gl.useProgram(p);gl.bindVertexArray(a);
      gl.uniform2f(u.viewport,w,h);gl.uniform2f(u.origin,ox,oy);gl.uniform2f(u.mouse,mx,my);
      gl.uniform1f(u.scale,scale);gl.uniform1f(u.wave,wave);gl.uniform1f(u.wind,force);
      gl.uniform3fv(u['touches[0]'],tapsBuf);
    }
    bind(main);gl.drawArrays(gl.TRIANGLES,0,3);
    bind(snow);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,count);
    gl.disable(gl.BLEND);gl.bindVertexArray(null);
  }
  function dispose(){
    if(disposed)return;disposed=true;
    for(const x of textures)gl.deleteTexture(x);
    for(const x of buffers)gl.deleteBuffer(x);
    for(const x of arrays)gl.deleteVertexArray(x);
    for(const x of progs)gl.deleteProgram(x);
  }
  return {render,dispose};
};
})();



;
/* Blue-hour inlet. Photograph, tide mesh and wet beach use separate coordinates.
   The two source cuts exclude the player, the caption, and the progress track. */
(()=>{
'use strict';
const scenes=window.TideCloseScenes=window.TideCloseScenes||{};
const math=`
precision highp float;
precision highp sampler2D;
uniform sampler2D coast, breakers, field;
uniform vec2 screen, gaze;
uniform float phase, wind;
uniform vec3 rings[5];
const float TAU=6.283185307179586, H=.408, AR=1.777777778;
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float bell(float v){return exp2(-1.442695*v*v);}
float luma(vec3 c){return dot(c,vec3(.24,.61,.15));}
float grain(vec2 p){
 vec3 v=fract(p.xyx*vec3(.1031,.103,.0973)); v+=dot(v,v.yzx+33.33);
 return fract((v.x+v.y)*v.z)-.5;
}
vec4 swell(vec2 p){return textureLod(field,p,0.)-.5;}
vec3 original(vec2 q,float level){
 return textureLod(coast,(q-vec2(50.,230.))/vec2(1184.,741.),level).rgb;
}
vec3 material(vec2 q,float level){
 return textureLod(breakers,(q-vec2(50.,1320.))/vec2(1184.,1141.),level).rgb;
}
vec2 plane(vec2 q){
 float rz=q.y-H+.284;
 return vec2((q.x-.5)*AR,-.923)/rz;
}
vec2 frame(vec2 p){
 float a=screen.x/screen.y/AR;
 return (p-.5)*vec2(min(1.,a),min(1.,1./a))+.5;
}
vec2 interaction(vec2 at){
 vec2 total=vec2(0.);
 for(int i=0;i<5;i++){
  float age=rings[i].z;
  if(age<0.||age>4.)continue;
  vec2 d=(at-frame(rings[i].xy))*vec2(AR,1.);
  d.y*=1.65+.76*sat(.92-at.y);
  float l=length(d);
  float delta=l-(.015+.196*age-.014*age*age);
  float life=(1.-exp(-17.*age))*exp(-1.15*age);
  float ripple=bell(delta/(.019+.008*age))*sin(166.*delta);
  float wake=bell((delta+.02)/(.035+.017*age))*(.58+.42*cos(203.*delta));
  total+=vec2(ripple,wake)*life;
 }
 return total;
}
// The wetting front has unequal run-up and backwash. Adjacent shoals lag one another.
vec4 runup(float x){
 float a=phase*3.-1.14+2.25*x+.61*sin(phase+4.9*x-.43);
 float s=sin(a), c=cos(a);
 float b=phase*2.+x*5.42+.46*sin(2.6*x+phase);
 float m=1.119-.449*x+.031*sin(6.4*x-.31)+.018*cos(12.4*x+1.1)+.012*sin(20.8*x-.77);
 float drift=.72+.24*sin(phase+1.85*x);
 float edge=m+wind*drift*(.066*s+.010*sin(2.*a+.59)+.021*sin(b)+.012*cos(4.*phase+8.25*x));
 edge+=.009*sin(13.1*x-2.*phase+.6*sin(a))+.005*sin(30.2*x+phase+2.1*cos(5.4*x-2.*phase));
 return vec4(edge,m,c,s);
}
// Shoaling waves travel shorewards. Their front curves, splits, and loses height in the shallows.
vec4 wave(vec2 q,vec2 P,vec4 tide){
 float d=q.y-H;
 vec2 a=vec2(cos(phase),sin(phase)),b=vec2(cos(2.*phase-.53),sin(2.*phase-.53));
 vec4 slow=swell(P*vec2(.14,.22)+.034*a+vec2(.13,.63));
 vec4 chop=swell(P*vec2(.39,.61)+.033*b+.036*slow.rg+vec2(.57,.25));
 float outer=P.y+.186*P.x+.042*sin(2.25*P.x+phase)+.036*cos(4.1*P.x+.9*P.y-2.*phase);
 float rel=q.y-tide.x;
 float place=1.43*outer+.20*slow.r+.052*chop.r+.083*sin(3.1*P.x+phase);
 float z1=place*TAU-3.*phase+1.07;
 float z2=TAU*(1.97*P.y+.22*P.x+.25*slow.r+.052*chop.r)-4.*phase+.94*sin(.98*P.x+phase);
 float z3=TAU*(1.08*P.y+.41*P.x+.146*slow.r)-2.*phase+.91;
 float train=sin(z1)+.30*sin(z1*2.-.64);
 float w= (.66*train+.33*sin(z2)+.31*sin(z3)+.56*slow.r+.22*chop.g);
 float slope=.64*cos(z1)+.39*cos(2.*z1-.64)+.39*cos(z2)+.21*cos(z3)+.44*chop.r;
 float tumbling=bell((cos(z1+.34)-1.)/.405)*(.63+.37*sin(P.x*3.1+phase));
 float fracture=bell((cos(z2-.1)-1.)/.52)*(.53+.47*cos(P.x*4.75-2.*phase));
 return vec4(w,slope,tumbling,fracture);
}
vec3 distant(vec2 p){
 float x=58.+1166.*p.x;
 float y=875.6+1320.*(p.y-H)-78.*sq(sat(1.-p.y/.275));
 float cloud=1.-smoothstep(601.,652.,y);
 float drift=cloud*wind;
 x+=drift*(5.35*sin(phase+.29)+1.08*sin(phase*2.+p.y*5.1)+.62*gaze.x);
 y+=drift*(1.13*cos(phase+1.9*p.x)+.46*gaze.y);
 vec2 uv=vec2(x,clamp(y,239.,964.));
 vec3 c=original(uv,0.);
 vec3 soft=original(uv,1.45);
 float mask=1.-smoothstep(.075,.155,luma(c));
 c=mix(c,soft,.28*mask)+.22*(c-soft)*(1.-mask);
 c+=clamp(c-soft,vec3(-.023),vec3(.026))*.36*smoothstep(629.,672.,y);
 float tint=smoothstep(.035,.22,luma(c));
 c*=mix(vec3(.966,1.016,1.18),vec3(1.09,1.085,1.084),tint);
 c+=vec3(.0025,.0055,.0100)*mask;
 c+=cloud*c*.018*sin(phase*2.+p.x*4.85);
 return c;
}
vec3 finish(vec3 col,vec2 uv){
 float sensor=grain(uv*screen);
 vec2 c=(uv-.5)*vec2(1.04,.82);
 col*=1.-.126*dot(c,c);
 col+=sensor*(.0058+.007*smoothstep(.06,.52,col.g));
 vec3 h=max(col-vec3(.78,.845,.886),vec3(0.));
 return clamp(col-h+vec3(.22,.155,.114)*(1.-exp(-h/vec3(.22,.155,.114))),0.,1.);
}
`;
const skyVS=`#version 300 es
precision highp float;
out vec2 st;
void main(){
 vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 st=vec2(v.x,1.-v.y);gl_Position=vec4(v*2.-1.,0.,1.);
}`;
const skyFS='#version 300 es\n'+math+`
in vec2 st;
out vec4 color;
void main(){
 vec2 p=frame(st);
 color=vec4(finish(distant(p),st),1.);
}
`;
const waterVS='#version 300 es\n'+math+`
layout(location=0) in vec2 st;
out vec2 uv;
out vec2 world;
out vec4 state;
out vec4 waves;
out vec2 hit;
void main(){
 float a=screen.x/screen.y/AR;
 vec2 p=frame(st);
 uv=p;
 state=runup(p.x);
 vec2 P=plane(p);
 hit=interaction(p);
 waves=wave(p,P,state);
 float d=p.y-H;
 float openSea=smoothstep(.023,.338,d);
 float shore=smoothstep(-.004,.127,state.x-p.y);
 float z=(.0018+.0072*openSea)*wind*waves.x+.0056*hit.x;
 z*=shore*smoothstep(.017,.069,d);
 float dx=((.0029*waves.y+.0015*waves.x)*openSea*wind+.0011*hit.x)*shore;
 world=P;
 vec2 pos=st+vec2(dx/min(1.,a),-z/min(1.,1./a));
 gl_Position=vec4(pos.x*2.-1.,1.-pos.y*2.,0.,1.);
}
`;
const waterFS='#version 300 es\n'+math+`
in vec2 uv;
in vec2 world;
in vec4 state;
in vec4 waves;
in vec2 hit;
out vec4 color;
vec4 sampleField(vec2 p){return texture(field,p)-.5;}
void main(){
 vec2 st=vec2(gl_FragCoord.x/screen.x,1.-gl_FragCoord.y/screen.y);
 vec2 p=uv;
 float d=p.y-H;
 vec2 P=world;
 float x=p.x;
 float sea=smoothstep(.03,.25,d);
 float near=smoothstep(.08,.48,d);
 float f=phase;
 vec2 a=vec2(sin(f),cos(f)),b=vec2(cos(2.*f-1.),sin(2.*f-1.)),c=vec2(sin(3.*f+.3),cos(3.*f+.3));
 float flow=state.w;
 float ebb=.5-.5*state.z;
 vec2 transport=wind*(a*.027+b*.011+vec2(.018,.072)*flow);
 vec4 mass=sampleField(P*vec2(.149,.188)+transport*.29+vec2(.32,.38));
 vec4 bent=sampleField(P*vec2(.318,.49)+.037*mass.rg+transport*.58+vec2(.26,.17));
 vec4 swirl=sampleField(P*vec2(.622,1.02)+.026*bent.rg+.037*mass.rg+transport*1.08+vec2(.31,.64));
 vec4 fine=sampleField(P*vec2(1.27,2.24)+.018*swirl.rg+.028*bent.rg+transport*1.72+.013*c);
 vec4 bed=sampleField(P*vec2(.24,.57)+vec2(.12,.53));
 vec4 sand=sampleField(P*vec2(1.18,1.91)+.014*bed.rg);
 float shoreBreak=.024*mass.r+.022*bent.r+.014*swirl.r+.006*swirl.g+.0028*fine.g;
 float rough=.033*bed.r+.009*bed.g+.003*sand.r+.002*sand.g+.0013*sand.b;
 float level=state.x-p.y+rough+shoreBreak+.011*hit.x;
 float beach=state.y-p.y+rough;
 float wash=smoothstep(-.0022,.0071,level);
 float wet=smoothstep(-.13,-.025,beach+.035*bed.r);
 float shoreline=bell(level/.086);
 float flood=bell((level-.068)/.136);
 float wake=bell((level-.035)/.064);
 float lip=bell((level-.006-.0012*fine.r)/.0084);
 float tilt=.12*waves.y+.075*bent.r+.084*swirl.g+.042*fine.g;
 float volume=sat(.55+.70*mass.r+.44*bent.r+.29*swirl.r+.15*swirl.g);
 float broken=sat(.52+.79*bent.g+.46*swirl.r+.52*swirl.g+.31*fine.r+.19*fine.g);
 float daylight=bell((x-.30+.058*mass.r)/.39);
 // Sample a clean strip of water just below the headland. Small normals disturb its reflection.
 vec2 rq=vec2(60.+1160.*x,908.+48.*smoothstep(.023,.178,d));
 rq.y+=clamp((waves.x*2.4+9.*bent.r+4.*swirl.g+1.3*fine.g)*sea,-10.,9.);
 rq.x+=clamp((7.*mass.r+3.*bent.r+1.32*waves.y)*sea,-6.,6.);
 vec3 warm=original(rq,.25);
 vec3 moon=mix(vec3(.045,.071,.117),vec3(.111,.152,.190),.34+.66*daylight);
 vec3 water=mix(warm,moon,smoothstep(.046,.242,d));
 water*=1.+(.13*waves.y+.08*bent.r+.12*swirl.g+.06*fine.g)*sea;
 water+=vec3(.058,.042,.029)*daylight*sea*sat(.44+waves.x*.33+tilt)*exp(-d*4.4);
 // The luminous population is patchy. It flashes where orbital velocity steepens the front.
 float depthBand=smoothstep(.113,.363,d+.119*(x-.5)+.075*mass.r+.026*bent.r);
 float cross=.55+.22*sin(3.6*P.x+2.1*P.y+f)+.28*mass.r+.19*bent.r;
 float crest=waves.z*(.49+.67*volume)+waves.w*(.22+.61*broken);
 float impact=sat(.8*crest+.31*max(0.,waves.y)+.21*volume);
 float uprush=(.50+.40*state.z+.10*flow);
 float excite=depthBand*(.205+.218*cross+.365*volume+.224*impact)+(.190+.18*uprush)*flood;
 float plume=sea*sat((.35+cross)*(.50*crest+.10*volume)+.16*max(0.,tilt));
 excite+=plume*(.24+.42*depthBand)+.17*wake;
 float bio=sat(excite);
 // Photo pigments, capillary streaks and suspended flashes move at different velocities.
 float srcY=1359.+745.*sat((d-.115)/.561)+16.*mass.r+5.2*bent.r-32.*flow-4.7*waves.x;
 srcY=clamp(srcY,1324.,2140.);
 float width=1050.-.47*(srcY-1330.);
 float sx=.041+.918*x+.019*sin(f+.3*p.y)+.009*a.y+.008*mass.r+.0025*bent.r;
 vec2 raw=vec2(63.+width*clamp(sx,.002,.998),srcY);
 vec3 originalBlue=material(raw,.0);
 vec3 diffused=material(raw,3.45);
 vec3 tint=material(raw,5.5);
 float resolve=smoothstep(.107,.193,d);
 vec3 micro=(originalBlue-diffused)*resolve;
 vec2 uv2=vec2(874.-744.*x,1358.+621.*sat((d-.113)/.56));
 uv2+=vec2(27.,28.)*b+vec2(12.,23.)*c+vec2(1.7,2.4)*swirl.rg+vec2(2.,3.)*waves.y;
 uv2=clamp(uv2,vec2(62.,1325.),vec2(910.,2040.));
 vec3 sparkle=(material(uv2,.04)-material(uv2,2.62))*resolve;
 float silver=max(0.,luma(micro));
 float foam=max(0.,luma(sparkle));
 float capillary=sat(.39+1.21*swirl.r+.63*swirl.g+.64*fine.r+.56*fine.g+.36*fine.b);
 vec3 dye=mix(tint,diffused,.82*resolve);
 dye*=vec3(.89,.997,1.03);
 dye+=vec3(.048,.073,.072)*(volume-.42)+vec3(.058,.116,.133)*tilt;
 dye=mix(dye,vec3(.256,.533,.693)+.2*dye,.21*sea);
 vec3 springLight=mix(vec3(.012,.078,.191),vec3(.013,.172,.293),cross);
 water+=springLight*plume*(1.-bio)*(.52+.48*sea);
 water=mix(water,dye,bio);
 water+=vec3(.018,.068,.091)*depthBand*impact;
 water+=(micro*(.96+.37*near)+sparkle*(.34+.37*broken))*bio;
 water+=vec3(.42,.65,.68)*(silver+.59*foam)*(.28+.62*volume)*bio;
 float lace=smoothstep(.27,.90,capillary)*(.39+.72*broken);
 float white=flood*(.011+.046*lace+.083*silver)+wake*(.022+.062*broken+.073*lace);
 white+=lip*(.030+.17*lace+.13*foam+.090*broken)*(.67+.62*uprush);
 white+=impact*depthBand*.062*lace;
 water+=vec3(.70,.89,.86)*white;
 water+=vec3(.017,.046,.049)*wake*(.55+.47*uprush);
 water+=vec3(.23,.51,.61)*hit.y*(.74+.30*broken)+vec3(.033,.084,.116)*hit.x;
 // Wet sand stays fixed. Reflected light and the thin layer of spent foam recede separately.
 vec2 ss=vec2(1094.+111.*sin(P.x*1.43+P.y*1.16),1913.+201.*sin(P.y*2.4-.31*P.x));
 vec3 soil=material(ss,2.1);
 vec3 dark=mix(vec3(.042,.049,.060),vec3(.056,.084,.114),wet);
 dark=mix(dark,soil,.23);
 dark+=vec3(.035,.035,.038)*(bed.r*.64+bed.g*.36+sand.g*.34+sand.b*.45);
 dark+=vec3(.018,.019,.018)*sand.a;
 float sheet=wet*(.36+.64*ebb)*sat(.53+.67*bed.r+.39*bed.g+.18*sand.r);
 dark+=vec3(.021,.088,.129)*sheet;
 float trail=bell((beach+.060+.021*bed.r)/.036)*sheet*(.68+.30*bed.g);
 dark+=vec3(.028,.100,.151)*trail;
 dark+=vec3(.011,.046,.101)*bell(level/.109);
 dark+=vec3(.020,.109,.256)*bell(level/.047)*(.70+.45*volume);
 dark+=vec3(.048,.138,.218)*bell((level+.002)/.015)*(.89+.37*bed.r+.22*broken);
 dark+=vec3(.103,.22,.33)*foam*sheet;
 dark+=vec3(.083,.182,.242)*hit.y*wet;
 // Flecks concentrate where capillary flow tears holes in the film.
 vec2 fleckUV=vec2(79.+642.*x+23.*sin(1.8*x+f),1488.+562.*d+21.*sin(3.01*x-2.*f)-12.*flow);
 vec3 flecks=material(fleckUV,.0)-material(fleckUV,2.7);
 float bits=max(0.,luma(flecks)-.024);
 float silverLine=bell((level-.004+.0026*fine.g)/.0026);
 float lacing=bell((level-.023-.016*bent.r-.009*swirl.g-.004*fine.r)/.0034);
 float lastReach=bell((beach+.041-.019*bed.r-.013*sand.r-.0032*sand.g)/.0027);
 float frayed=bell((level+.007+.011*swirl.r+.004*fine.g)/.0033);
 // Two staggered cuts of the actual capillary texture preserve small, directional details at 4K.
 vec2 grains=vec2(x*3.94+.34*P.x,d*3.31+.38*P.y)+vec2(.011,.032)*waves.x;
 grains+=vec2(.016,.047)*mass.rg+vec2(.008,.010)*bent.rg+vec2(.05,.069)*a+vec2(.011,.045)*b;
 grains.y+=.042*flow+.038*hit.x;
 vec2 ga=fract(grains),gb=fract(grains+vec2(.516,.432));
 vec2 ca=(ga-.5)*2.,cb=(gb-.5)*2.;
 float wa=(1.-sq(ca.x))*(1.-sq(ca.y)),wb=(1.-sq(cb.x))*(1.-sq(cb.y));
 wa=wa*wa;wb=wb*wb;
 float lod=clamp(log2(2640./screen.x),0.,2.4);
 vec2 pga=vec2(116.,1384.)+ga*vec2(583.,491.);
 vec2 pgb=vec2(188.,1440.)+gb*vec2(566.,520.);
 vec3 fineA=material(pga,lod)-material(pga,lod+1.68);
 vec3 fineB=material(pgb,lod)-material(pgb,lod+1.68);
 vec3 film=(wa*fineA+wb*fineB)/max(.041,wa+wb);
 float shimmer=max(0.,luma(film)-.015);
 water+=film*(.38*sea+.53*bio+.41*lip);
 water+=vec3(.34,.50,.58)*shimmer*bio*(.56+.67*broken);
 dark+=vec3(.47,.83,.93)*shimmer*(.09+.79*sheet+.73*frayed)*wet;
 vec3 col=mix(dark,water,wash);
 col+=vec3(.52,.74,.71)*silverLine*(.05+.17*lace+.19*capillary*broken);
 col+=vec3(.49,.68,.63)*lacing*(.17*lace+.074*capillary+.68*bits)*wash;
 col+=vec3(.077,.22,.29)*frayed*(.14+.67*lace+.66*bits)*(.37+.63*ebb);
 col+=vec3(.017,.100,.123)*lastReach*(1.-wash)*sheet*sat(.45+2.5*sand.g+1.1*sand.b);
 col+=vec3(.41,.78,.85)*bits*(.35*sea*bio+sheet*(1.-wash)*.43);
 if(d<.083)col=mix(distant(p),col,smoothstep(.031,.079,d));
 color=vec4(finish(col,st),1.);
}`;
function spectrum(){
 const N=512,n=N*N,out=new Uint8Array(n*4),buf=new Float32Array(n);
 let seed=0x62f47ca3;
 function rand(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;}
 for(let k=0;k<3;k++){
  buf.fill(0);let amp=1,energy=0;
  for(let dim=[8,32,128][k];dim<=N;dim*=2){
   const tile=Float32Array.from({length:dim*dim},()=>rand()-.5);
   const mask=dim-1,sc=dim/N;
   for(let y=0;y<N;y++){
    const b=y*sc,iy=b|0,fy=b-iy,t=fy*fy*(3-2*fy);
    const a=iy*dim,c=((iy+1)&mask)*dim;
    for(let x=0;x<N;x++){
     const p=x*sc,ix=p|0,fx=p-ix,s=fx*fx*(3-2*fx),nx=(ix+1)&mask;
     buf[y*N+x]+=amp*((tile[a+ix]*(1-s)+tile[a+nx]*s)*(1-t)+(tile[c+ix]*(1-s)+tile[c+nx]*s)*t);
    }
   }
   energy+=amp*amp;amp*=.603;
  }
  const gain=201/Math.sqrt(energy);
  for(let i=0;i<n;i++)out[4*i+k]=Math.min(255,Math.max(0,127.5+buf[i]*gain));
 }
 for(let i=0;i<n;i++)out[4*i+3]=rand()*256;
 return out;
}
function shoal(cols,rows){
 const points=new Float32Array((cols+1)*(rows+1)*2);
 const indices=new Uint32Array(cols*rows*6);
 let i=0,j=0;
 for(let y=0;y<=rows;y++){
  for(let x=0;x<=cols;x++){
   points[i++]=x/cols*1.032-.016;
   points[i++]=.367+.686*(y/rows);
   if(x<cols&&y<rows){
    const v=x+y*(cols+1),b=v+cols+1;
    indices[j++]=v;indices[j++]=b;indices[j++]=v+1;
    indices[j++]=b;indices[j++]=b+1;indices[j++]=v+1;
   }
  }
 }
 return{points,indices};
}
function cut(source,y,h){
 const c=document.createElement('canvas');c.width=1184;c.height=h;
 const ctx=c.getContext('2d',{alpha:false});
 ctx.drawImage(source,50,y,1184,h,0,0,1184,h);
 return c;
}
scenes.shore=function(canvas){
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,stencil:false,depth:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
 if(!gl)throw Error('夜光海岸需要 WebGL 2。');
 const src=window.TideAssets.shore;
 if(!src)throw Error('缺少海岸底片。');
 const touch=new Float32Array(15);
 let disposed=false,sky,water,geo,vbo,ebo,count,images;
 function program(v,f){
  const p=gl.createProgram();
  for(const [kind,s] of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){
   const sh=gl.createShader(kind);gl.shaderSource(sh,s);gl.compileShader(sh);
   if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
   gl.attachShader(p,sh);gl.deleteShader(sh);
  }
  gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);
  const u={};
  for(const k of ['screen','phase','wind','gaze','rings[0]','coast','breakers','field'])u[k]=gl.getUniformLocation(p,k);
  gl.uniform1i(u.coast,0);gl.uniform1i(u.breakers,1);gl.uniform1i(u.field,2);
  return{p,u};
 }
 function upload(i,pixels){
  const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  if(i===2)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,i===2?gl.REPEAT:gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,i===2?gl.REPEAT:gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);return t;
 }
 function build(){
  sky=program(skyVS,skyFS);water=program(waterVS,waterFS);
  images=[upload(0,cut(src,230,741)),upload(1,cut(src,1320,1141)),upload(2,spectrum())];
  const {points,indices}=shoal(444,168);count=indices.length;
  geo=gl.createVertexArray();gl.bindVertexArray(geo);
  vbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  ebo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ebo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.bindVertexArray(null);
 }
 build();
 function lost(e){e.preventDefault();}
 function restored(){if(!disposed)build();}
 canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 return{
  render({t=0,dt=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
   if(disposed||!canvas.width||!canvas.height||gl.isContextLost())return;
   const w=canvas.width,h=canvas.height;
   const f=((t%20)+20)%20*Math.PI/10;
   const amp=Math.min(1.45,Math.max(.18,Math.sqrt(Math.max(0,wind))));
   for(let i=0;i<5;i++){const a=taps[taps.length-1-i];touch[i*3]=a?a.x:0;touch[i*3+1]=a?a.y:0;touch[i*3+2]=a?a.age:-1;}
   gl.viewport(0,0,w,h);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
   gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);
   for(let i=0;i<images.length;i++){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,images[i]);}
   function uniforms(layer){
    const {p,u}=layer;gl.useProgram(p);gl.uniform2f(u.screen,w,h);gl.uniform1f(u.phase,f);
    gl.uniform1f(u.wind,amp);gl.uniform2f(u.gaze,x*depth,y*depth);gl.uniform3fv(u['rings[0]'],touch);
   }
   gl.bindVertexArray(null);uniforms(sky);
   gl.enable(gl.SCISSOR_TEST);
   const span=Math.max(.12,1.77777778*h/w);
   const h0=Math.min(h,Math.ceil(h*(.50+.024/span)));
   gl.scissor(0,h-h0,w,h0);gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST);
   gl.bindVertexArray(geo);uniforms(water);gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
   gl.bindVertexArray(null);
  },
  dispose(){
   if(disposed)return;disposed=true;
   canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);
   gl.deleteBuffer(vbo);gl.deleteBuffer(ebo);gl.deleteVertexArray(geo);
   gl.deleteProgram(sky.p);gl.deleteProgram(water.p);
   for(const t of images)gl.deleteTexture(t);
  }
 };
};
})();






;
/* Near focus · Blue morpho
   The four grids share a hinge at the thorax. Only the clean 1128 × 1420
   window of the source is ever transferred to the material atlas. */
;(()=>{
'use strict';
const SIZE=[1128,1420], ORIGIN=[78,124];
const V='#version 300 es\n'+`
precision highp float;
layout(location=0) in vec2 photo;
uniform vec4 frame;
uniform mat2 view;
uniform vec2 beat;
uniform vec4 pose;
uniform vec2 tilt;
uniform vec2 breath;
uniform highp int part;
uniform sampler2D rawMap;
out vec2 tc;
out vec3 normal;
out vec3 pos;
out vec3 fibre;
out vec2 response;
vec2 turn(vec2 p,float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c)*p;}
vec3 surface(vec2 px){
 vec2 rel=px-vec2(900.,1090.);
 vec2 axis=normalize(vec2(-.789,.614));
 float d=dot(rel,axis);
 float along=dot(rel,vec2(axis.y,-axis.x));
 float r=max(0.,d);
 float u=r*.00152;
 float f=length(rel)*.00140;
 float a=atan(rel.y,-rel.x);
 float z=0.;
 vec2 q=rel;
 if(part==0||part==1){
   bool fore=part==0;
   float lag=clamp(f,0.,1.3);
   float base=fore?.326:.259;
   float bend=beat.x+beat.y*lag+pose.x*(along*.0016);
   float roll=pose.y+pose.z*lag;
   float camber=sin(min(3.17,u*3.10))*(fore?16.:11.);
   float fan=(fore?13.9:10.8)*a;
   float fold=(1.-exp(-f*4.2))*(3.4*cos(fan+f*1.9)+1.6*sin(fan*1.67-f*.76));
   vec2 tex=(px-vec2(78.,124.))/vec2(1128.,1420.);
   vec3 local=textureLod(rawMap,tex,3.12).rgb;
   float scallop=(local.b*.94+local.g*.63-local.r*.58);
   float h=camber+fold+2.9*scallop;
   float l=r/cos(base);
   float dh=l*cos(base+bend)-r-h*sin(bend);
   z=l*sin(base+bend)+h*cos(bend);
   q+=axis*dh;
   q=turn(q,roll);
   q=view*q;
 }else if(part==2){
   q=mat2(1.314,.076,-.084,.511)*rel;
   vec2 ortho=normalize(vec2(.648,-.762));
   float ext=max(0.,dot(q,ortho));
   float rot=beat.x+beat.y*ext*.00138;
   float span=ext/cos(-.457);
   float relief=8.5*sin(rel.x*.016+rel.y*.003)*smoothstep(.0,550.,ext);
   q+=ortho*(span*cos(rot-.457)-ext-relief*sin(rot));
   z=span*sin(rot-.457)+relief;
   q=turn(q,pose.y+.004*pose.x);
 }else{
   q=view*q;
   float thorax=exp(-dot(rel,rel)*.00031);
   z=12.*thorax+2.*breath.y*thorax;
   q+=rel*thorax*(.009*breath.y);
 }
 vec3 P=vec3(q,z);
 P.xz=turn(P.xz,tilt.x);P.yz=turn(P.yz,tilt.y);
 P.xy+=breath;
 return P;
}
void main(){
 tc=(photo-vec2(78.,124.))/vec2(1128.,1420.);
 vec3 p=surface(photo);
 vec3 tangent=surface(photo+vec2(1.5,0.))-p;
 vec3 vertical=surface(photo+vec2(0.,1.5))-p;
 normal=normalize(cross(tangent,vertical));
 pos=p;
 vec2 f=normalize(photo-vec2(896.,1093.));
 fibre=normalize(f.x*tangent+f.y*vertical);
 response=vec2(beat.x+beat.y*min(1.2,length(photo-vec2(900.,1090.))*.00140),pose.w);
 vec2 pt=frame.xy+p.xy*frame.zw;
 gl_Position=vec4(pt,clamp(-p.z*.001,-.9,.9),1.);
}`;
const F='#version 300 es\n'+`
precision highp float;
in vec2 tc;
in vec3 normal;
in vec3 pos;
in vec3 fibre;
in vec2 response;
uniform sampler2D rawMap;
uniform sampler2D clothMap;
uniform highp int part;
uniform vec2 lens;
out vec4 frag;
float sq(float x){return x*x;}
void main(){
 vec4 mat=texture(clothMap,tc);
 vec2 p=tc*vec2(1128.,1420.)+vec2(78.,124.);
 float density=max(length(dFdx(p)),length(dFdy(p)));
 vec3 c=mat.rgb;
 float ink=max(c.b,max(c.r,c.g));
 if(ink<.004){frag=vec4(0.,0.,0.,1.);return;}
 vec3 N=normalize(normal);
 vec3 V=normalize(vec3(-pos.xy*.00025,1.));
 vec3 T=normalize(fibre);
 vec3 H=normalize(normalize(vec3(.49+lens.x,-.46+lens.y,1.26))+V);
 float facing=dot(H,N);
 float directional=dot(T,H);
 float delta=response.x;
 float groove=(mat.a-.5)*.21;
 float lap=smoothstep(.035,.34,c.b-c.r*.68);
 float tilt=(facing-.945)*2.2+directional*.38+groove;
 float spectrum=exp(-sq((tilt+.095)*3.2));
 float corona=exp(-sq((tilt-.016)*6.5));
 float shift=clamp((spectrum-.48)*.14+delta*.58+response.y*.043,-.14,.14);
 float sweep=.955+.065*spectrum+.065*corona+delta*.68;
 float nearField=clamp(.5+.5*N.y+.28*N.x,.04,1.);
 vec3 glaze=vec3(.94,1.+shift,.995-shift*.18);
 c*=mix(vec3(1.),glaze*sweep,lap);
 c+=vec3(.008,.027,.048)*lap*corona*nearField;
 float high=smoothstep(.15,.72,mat.r);
 c+=c*high*(.07*response.y+.068*corona-.05);
 // Replace the missing top octave at high magnification with high-pass
 // samples from the photographed scale bed. Both windows lie on the
 // membrane. Their long axis follows the local vein fan. Nothing moves
 // relative to the underlying scale, even when the wing folds.
 vec2 d=(p-vec2(904.,1115.))*vec2(-1.,1.);
 float radius=length(d);
 float theta=atan(d.y,d.x);
 vec2 comb=vec2(radius,theta*(320.+radius*.24));
 float resolve=1.-smoothstep(.29,.92,density);
 float coat=lap*resolve*(1.-smoothstep(.17,.55,c.r))*smoothstep(.075,.4,c.b);
 if(coat>.001){
   vec2 band1=comb*vec2(2.94,3.18)+vec2(.18*comb.y,7.5*sin(comb.x*.043)+.07*comb.x);
   vec2 band2=comb*vec2(1.67,2.24)+vec2(.23*comb.y,6.8*sin(comb.x*.028)-.12*comb.x);
   vec2 q1=1.-abs(fract(band1/vec2(380.,130.))*2.-1.);
   vec2 q2=1.-abs(fract(band2/vec2(452.,160.))*2.-1.);
   vec2 grain1=(vec2(301.,933.)+q1*vec2(190.,65.)-vec2(78.,124.))/vec2(1128.,1420.);
   vec2 grain2=(vec2(365.,1084.)+q2*vec2(226.,80.)-vec2(78.,124.))/vec2(1128.,1420.);
   vec4 cut1=textureLod(clothMap,grain1,.37);
   vec4 cut2=textureLod(clothMap,grain2,.38);
   vec2 freq=clamp(vec2(cut1.a,cut2.a)-.5,vec2(-.089),vec2(.089));
   freq*=1.-smoothstep(vec2(.063),vec2(.21),vec2(cut1.r,cut2.r));
   float brush=dot(freq,vec2(.91,.46));
   c*=1.+coat*(brush*(.89+.28*corona)+.119*(mat.a-.5));
 }
 if(part==2)c*=vec3(.87,.91,.965);
 frag=vec4(c,1.);
}`;
// The magnification pass is done once. A four-lobed cubic filter retains
// the real dark vein boundaries without inventing light streaks or flecks.
const QUAD=`#version 300 es
precision highp float;
out vec2 uv;
void main(){
 vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 uv=p;gl_Position=vec4(2.*p-1.,0.,1.);
}`;
const BAKE=`#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D rawMap;
out vec4 frag;
vec4 kernel(float t){
 float s=t*t, u=s*t;
 return vec4(-.5*t+s-.5*u,1.-2.5*s+1.5*u,.5*t+2.*s-1.5*u,-.5*s+.5*u);
}
void main(){
 vec2 wh=vec2(textureSize(rawMap,0));
 vec2 at=uv*wh-.5,i=floor(at),f=fract(at);
 vec4 ax=kernel(f.x),ay=kernel(f.y);
 vec2 mid=vec2(ax.y+ax.z,ay.y+ay.z);
 vec2 t=vec2(ax.z,ay.z)/mid;
 vec2 lo=(i-.5)/wh,hi=(i+2.5)/wh,cen=(i+.5+t)/wh;
 vec3 c=
 (texture(rawMap,lo).rgb*ax.x+texture(rawMap,vec2(cen.x,lo.y)).rgb*mid.x+texture(rawMap,vec2(hi.x,lo.y)).rgb*ax.w)*ay.x+
 (texture(rawMap,vec2(lo.x,cen.y)).rgb*ax.x+texture(rawMap,cen).rgb*mid.x+texture(rawMap,vec2(hi.x,cen.y)).rgb*ax.w)*mid.y+
 (texture(rawMap,vec2(lo.x,hi.y)).rgb*ax.x+texture(rawMap,vec2(cen.x,hi.y)).rgb*mid.x+texture(rawMap,hi).rgb*ax.w)*ay.w;
 c=max(c,vec3(0.));
 vec3 small=textureLod(rawMap,uv,1.16).rgb;
 vec3 body=textureLod(rawMap,uv,3.46).rgb;
 float fine=dot(c-small,vec3(.11,.51,.38));
 float cover=smoothstep(.025,.225,body.b-body.r*.74+body.g*.26);
 float wet=smoothstep(.04,.53,c.g*.4+c.b*.6);
 float sheen=smoothstep(.24,.79,c.r);

 float support=smoothstep(.02,.3,c.b-c.r);
 c+=clamp((c-small)*.27,vec3(-.036),vec3(.034))*cover;
 c*=mix(vec3(.835,.984,1.04),vec3(1.),sheen);
 c=mix(c,c*vec3(1.04,.965,1.018),support);
 c*=.43+.57*cover;
 c+=vec3(.003,.008,.009)*support*wet;
 c*=1.-.16*sheen*cover;
 float magenta=smoothstep(.025,.22,c.r-c.g);
 c=mix(c,vec3(.58,.82,1.)*dot(c,vec3(.37,.29,.34)),magenta);
 float clean=1.-smoothstep(.017,.097,max(small.r,c.r));
 frag=vec4(c,.5+clamp(fine*3.5,-.5,.5)*clean);
}`;
function createGL(gl,image){
 const owned={vao:[],tex:[],buffers:[],programs:[]};
 const program=(a,b)=>{
   const p=gl.createProgram();
   for(const [kind,source] of [[gl.VERTEX_SHADER,a],[gl.FRAGMENT_SHADER,b]]){
     const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
     if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
     gl.attachShader(p,s);gl.deleteShader(s);
   }
   gl.linkProgram(p);
   if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
   owned.programs.push(p);return p;
 };
 const p=program(V,F),bake=program(QUAD,BAKE),loc={};
 for(const k of ['frame','view','pose','beat','tilt','lens','part','clothMap','rawMap','breath'])loc[k]=gl.getUniformLocation(p,k);
 const raw=document.createElement('canvas');raw.width=SIZE[0];raw.height=SIZE[1];
 const ctx=raw.getContext('2d',{alpha:false});
 const sx=(image.naturalWidth||image.width)/1284,sy=(image.naturalHeight||image.height)/2778;
 ctx.drawImage(image,ORIGIN[0]*sx,ORIGIN[1]*sy,SIZE[0]*sx,SIZE[1]*sy,0,0,...SIZE);
 const texture=(slot,size,src)=>{
   const obj=gl.createTexture();gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,obj);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   if(src){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);gl.generateMipmap(gl.TEXTURE_2D)}
   else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,size[0],size[1],0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   owned.tex.push(obj);return obj;
 };
 gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
 const source=texture(0,SIZE,raw),factor=gl.getParameter(gl.MAX_TEXTURE_SIZE)>=2840?2:1;
 const dims=SIZE.map(x=>x*factor),cloth=texture(1,dims);
 gl.disable(gl.DITHER);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);
 const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
 gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,cloth,0);
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Cannot prepare wing material');
 gl.useProgram(bake);gl.uniform1i(gl.getUniformLocation(bake,'rawMap'),0);
 gl.viewport(0,0,...dims);gl.drawArrays(gl.TRIANGLES,0,3);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fbo);
 gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,cloth);gl.generateMipmap(gl.TEXTURE_2D);
 raw.width=raw.height=1;
 const split=x=>Math.min(1424,Math.max(1123,1132+(845-x)*.505+.00037*Math.max(0,720-x)**2));
 function mesh(cols,rows,x0,x1,v0,v1){
   const points=[],idx=[];
   for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
     const u=x0+(x1-x0)*x/cols;
     const lo=v0?v0:split(u),hi=v1?v1:split(u);
     points.push(u,lo+(hi-lo)*y/rows);
     let a=y*(cols+1)+x;
     if(x<cols&&y<rows)idx.push(a,a+1,a+cols+1,a+cols+1,a+1,a+cols+2);
   }
   const vao=gl.createVertexArray();gl.bindVertexArray(vao);owned.vao.push(vao);
   for(const [type,data] of [[gl.ARRAY_BUFFER,new Float32Array(points)],[gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx)]]){
     const bb=gl.createBuffer();owned.buffers.push(bb);gl.bindBuffer(type,bb);gl.bufferData(type,data,gl.STATIC_DRAW);
   }
   gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
   return {vao,count:idx.length};
 }
 const meshes=[
   mesh(142,92,78,851,719,0),mesh(113,66,312,1150,0,1544),
   mesh(66,119,851,1206,124,933),mesh(50,38,851,1206,933,0)
 ];
 gl.bindVertexArray(null);gl.useProgram(p);gl.uniform1i(loc.rawMap,0);gl.uniform1i(loc.clothMap,1);
 const dispose=()=>{
   for(const a of owned.vao)gl.deleteVertexArray(a);
   for(const a of owned.buffers)gl.deleteBuffer(a);
   for(const a of owned.tex)gl.deleteTexture(a);
   for(const a of owned.programs)gl.deleteProgram(a);
 };
 return {p,loc,source,cloth,meshes,dispose};
}
const {sin,cos,exp,min,max,PI}=Math;
const limit=(x,l,h)=>min(h,max(l,x));
window.TideCloseScenes=window.TideCloseScenes||{};
window.TideCloseScenes.wing=canvas=>{
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
 const image=window.TideAssets&&window.TideAssets.wing;
 if(!gl||!image)throw Error('Wing requires WebGL 2 and its reference texture');
 let state=createGL(gl,image),disposed=false;
 const render=({t=0,wind=1,depth=1,x=0,y=0,taps=[]}={})=>{
   const w=canvas.width,h=canvas.height;if(disposed||gl.isContextLost()||!w||!h)return;
   const {p,loc:l,meshes,source,cloth}=state;
   const phase=((Math.round(t*1e6)%20000000)+20000000)%20000000*(2*PI/20000000);
   const scale=limit(.68+.32*wind,.44,1.40),dx=limit(x*depth,-1.5,1.5),dy=limit(y*depth,-1.5,1.5);
   const a=phase,breathing=.74*sin(3*a+.52)+.26*sin(6*a-1.25);
   const rise=.81*sin(2*a-.19)+.19*sin(5*a+.33);
   const drift=.71*sin(a+.6)+.29*cos(3*a-.8);
   const aspect=w/h;
   const width=min(1060,614*aspect),height=width/aspect;
   const flip=-1,root=.665,rootY=.6;
   const angle=.139,c=cos(angle),s=sin(angle);
   gl.viewport(0,0,w,h);gl.disable(gl.DITHER);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
   gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,source);
   gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,cloth);
   gl.useProgram(p);gl.uniformMatrix2fv(l.view,false,[c,s,-s,c]);
   gl.uniform4f(l.frame,(root*2-1)*flip,1-rootY*2,flip*2/width,-2/height);
   gl.uniform2f(l.tilt,.018*dx+.0045*drift,.015*dy+.0038*rise);
   gl.uniform2f(l.breath,.68*drift*scale,.94*breathing*scale);
   gl.uniform2f(l.lens,.15*dx+.128*sin(a+.1),.12*dy+.084*sin(2*a-1.18));
   // Separate physical joints, span-dependent inertia and local recoil.
   gl.enable(gl.BLEND);gl.blendEquation(gl.MAX);gl.blendFunc(gl.ONE,gl.ONE);
   for(const id of [2,1,0,3]){
     let impulse=0;
     for(const e of taps){
       if(!e||e.age<0||e.age>3)continue;
       const u=id===2?.115:id===1?.65:.75,v=id===2?.14:id===1?.9:.4;
       const d=Math.hypot((e.x-u)*1.4,e.y-v),age=e.age-.19*d;
       if(age>0)impulse+=exp(-age*2.2-d*1.8)*sin(8.2*age);
     }
     impulse=limit(impulse,-1,1);
     const sec=id===1,far=id===2;
     const ph=sec?-.29:far?.73:0;
     const wave=.56*sin(2*a+.13+ph)+.27*sin(3*a-.61+ph)+.17*cos(5*a+ph);
     const tail=.7*sin(2*a-.54+ph)+.3*sin(4*a-1.6+ph);
     const r=(far?.065:sec?.053:.069)*wave*scale+.035*impulse;
     const lag=(far?.021:sec?.015:.026)*(tail-wave)*scale;
     const twist=.029*sin(2*a+.18+ph)*scale+.009*dx;
     const rot=(sec?-.010:far?-.013:.012)*(.6*rise+.4*wave)*scale+.009*impulse;
     const tip=(sec?-.0048:.0063)*tail*scale;
     const glint=.7*sin(2*a-.53+ph)+.3*sin(5*a+1.3+ph);
     gl.uniform2f(l.beat,r,lag);gl.uniform4f(l.pose,twist,rot,tip,glint);
     gl.uniform1i(l.part,id);gl.bindVertexArray(meshes[id].vao);
     gl.drawElements(gl.TRIANGLES,meshes[id].count,gl.UNSIGNED_SHORT,0);
   }
   gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
 };
 function lost(e){e.preventDefault()}
 function restored(){if(!disposed)state=createGL(gl,image)}
 canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 return {render,dispose(){
   if(disposed)return;disposed=true;
   canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);
   if(!gl.isContextLost())state.dispose();
 }};
};
})();





;
/* Wind through the crown. Source coordinates use the upper-left corner of
   the photo, after excluding the phone margins and status bar. */
;(()=>{
'use strict';
const registry=window.TideCloseScenes=window.TideCloseScenes||{};
const full=`#version 300 es
precision highp float;
out vec2 uv;
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 uv=p;gl_Position=vec4(p*2.-1.,0.,1.);
}`;
const prefix=`#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 color;
const vec3 lum=vec3(.2126,.7152,.0722);
float sat(float a){return clamp(a,0.,1.);}
float ease(float a){return a*a*(3.-2.*a);}
float bump(vec2 p,vec2 o,vec2 size){
 vec2 d=(p-o)/size;return exp2(-dot(d,d));
}
float h2(vec2 q){
 vec3 p=fract(q.xyx*vec3(.1031,.103,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);
}
float n2(vec2 q){
 vec2 f=fract(q),p=floor(q);f=f*f*(3.-2.*f);
 return mix(mix(h2(p),h2(p+vec2(1,0)),f.x),mix(h2(p+vec2(0,1)),h2(p+1.),f.x),f.y);
}
const vec2 extent=vec2(1496.,841.5);
const vec2 origin=vec2(-382.,64.);
const float border=.018;
`;
const environment=prefix+`
uniform sampler2D raw;
vec3 photo(vec2 p){
 vec2 q=clamp(p,vec2(6.,3.),vec2(1135.,1548.));
 return textureLod(raw,(q+vec2(76.,134.))/vec2(1284.,2778.),0.).rgb;
}
vec3 detail(vec2 p){
 vec2 q=clamp(p,vec2(6.,3.),vec2(1135.,1548.));
 vec3 a=photo(q),b=textureLod(raw,(q+vec2(76.,134.))/vec2(1284.,2778.),1.6).rgb;
 return clamp(a+(a-b)*.29,0.,1.);
}
float branch(vec2 p,vec2 a,vec2 b,float r1,float r2){
 vec2 d=b-a;float t=clamp(dot(p-a,d)/dot(d,d),0.,1.);
 float radius=mix(r1,r2,t);
 return 1.-smoothstep(radius-3.,radius+17.,length(p-a-t*d));
}
float rigid(vec2 s){
 vec2 q=(s-origin)/extent*vec2(1440.,810.);
 float r=branch(q,vec2(912.,851.),vec2(950.,580.),80.,73.);
 r=max(r,branch(q,vec2(923.,771.),vec2(888.,454.),50.,43.));
 r=max(r,branch(q,vec2(892.,472.),vec2(930.,221.),48.,42.));
 r=max(r,branch(q,vec2(916.,560.),vec2(959.,331.),36.,21.));
 r=max(r,branch(q,vec2(971.,573.),vec2(1145.,412.),53.,41.));
 r=max(r,branch(q,vec2(1145.,413.),vec2(1316.,203.),41.,31.));
 r=max(r,branch(q,vec2(1316.,203.),vec2(1450.,112.),31.,33.));
 r=max(r,branch(q,vec2(934.,199.),vec2(1036.,-31.),42.,41.));
 r=max(r,branch(q,vec2(866.,784.),vec2(646.,604.),64.,33.));
 r=max(r,branch(q,vec2(1146.,410.),vec2(1233.,540.),25.,15.));
 r=max(r,branch(q,vec2(1192.,363.),vec2(1450.,244.),24.,21.));
 r=max(r,branch(q,vec2(1208.,522.),vec2(1454.,522.),12.,8.));
 r=max(r,branch(q,vec2(1003.,344.),vec2(1251.,249.),14.,8.));
 r=max(r,branch(q,vec2(1110.,651.),vec2(1010.,643.),10.,17.));
 r=max(r,branch(q,vec2(798.,122.),vec2(668.,-15.),29.,30.));
 r=max(r,branch(q,vec2(777.,110.),vec2(391.,189.),11.,6.));
 r=max(r,branch(q,vec2(403.,186.),vec2(26.,128.),6.,18.));
 r=max(r,branch(q,vec2(620.,517.),vec2(846.,450.),9.,16.));
 r=max(r,branch(q,vec2(613.,390.),vec2(863.,327.),5.,13.));
 return r;
}

vec3 foliage(vec2 p){
 vec3 c=detail(p);
 if(p.x<177.) {
   float v=n2(p*.0093),a=n2(p*.034+.7),f=n2(p*.077+4.2),j=n2(p*.153+.2);
   float k=(v-.5)*39.+(a-.5)*35.+(f-.5)*23.+(j-.5)*10.;
   vec2 q=vec2(-.645*p.x+110.+.021*(p.y-471.),.744*(p.y-514.)+1047.+.067*(p.x+187.));
   vec3 top=detail(q);
   vec2 r=vec2(862.+.609*(p.x+215.)+.303*(p.y-745.),165.+.609*(p.y-680.)-.303*(p.x+215.));
   vec3 low=detail(r);
   // Fill the lower edge with understory seen through the open crown.
   vec2 understory=vec2(737.+.64*(p.x+186.)+.25*(p.y-678.),233.+.628*(p.y-862.)-.265*(p.x+173.));
   low=mix(low,detail(understory),smoothstep(745.,794.,p.y+k-.125*(p.x+102.)));
   low*=vec3(.736,.871,.825);
   low+=vec3(.011,.031,.039);
   vec2 m=vec2(261.+.845*(p.x+190.)+.18*(p.y-212.),424.+.77*(p.y-224.)-.18*(p.x+190.));
   vec3 high=detail(m);
   float above=1.-smoothstep(245.,298.,p.y-.177*p.x+k);
   float below=smoothstep(552.,569.,p.y-.176*(p.x+170.)+.8*k+.4*(j-.49)*17.+(dot(low,lum)-.28)*19.);
   vec3 ext=mix(mix(top,high,above),low,below);
   float seam=p.x-57.+k+.043*(p.y-410.)+39.*cos(p.y*.0151+.83);
   c=mix(ext,c,smoothstep(-18.,13.,seam));
 }
 return c;
}
void main(){
 vec2 p=origin+(uv*(1.+2.*border)-border)*extent;
 vec3 c=foliage(p);
 float sky=smoothstep(.02,.25,c.b-c.r)*smoothstep(.012,.09,c.b-.885*c.g);
 float lime=smoothstep(.016,.142,c.g-.36*c.b-.524*c.r);
 float l=dot(c,lum);
 
 vec3 lift=(.023+.059*lime)*pow(clamp(1.-l,0.,1.),1.1)*smoothstep(.016,.101,l)*vec3(.813,1.,.778);
 c+=lift*(1.-sky);
 c+=vec3(.015,.033,.051)*sky;
 c=mix(c,c*vec3(1.057,1.009,.919),.4*lime);
 c+=vec3(.014,.026,.037)*bump(p,vec2(748.,458.),vec2(436.,270.))*smoothstep(.033,.23,l);
 float fixedTrunk=rigid(p);
 float shelter=dot(textureLod(raw,(clamp(p,vec2(14.,8.),vec2(1123.,1534.))+vec2(76.,134.))/vec2(1284.,2778.),2.8).rgb,lum);
 float pliancy=.47+.4*smoothstep(.037,.283,l)+.11*smoothstep(.022,.151,shelter);
 color=vec4(c,(1.-fixedTrunk)*pliancy);
}`;

const reveal=prefix+`
uniform sampler2D env;
uniform vec2 ratio,look;
uniform vec4 clock;
uniform vec4 touches[4];
vec2 waves(vec2 q,float t,float z){
 vec2 p=vec2(q.x*1.777777778,q.y);
 // Every temporal frequency is an integer harmonic of a 20 s rotation.
 float phase=3.*t-p.x*4.9-p.y*1.73+z;
 float gust=.74+.20*sin(2.*t-p.x*2.1+.9)+.154*sin(3.*t-p.y*1.46-z);
 float w=sin(phase)+.64*sin(5.*t-p.x*8.53+p.y*3.24-.9*z)+.285*sin(8.*t+p.y*17.1-p.x*9.25+.37);
 float e=cos(4.*t+1.24*(-p.x*4.9-p.y*1.73+z)+2.1)+.43*cos(6.*t-p.x*6.3+p.y*12.12+.41*z);
 return vec2(w*.931,e*.59)*gust;
}
void main(){
 vec2 viewUV=vec2(uv.x,1.-uv.y);
 vec2 q=(viewUV-.5)*ratio+.5;
 vec2 e=(q+border)/(1.+2.*border);
 vec4 fixedCell=textureLod(env,e,4.1);
 float t=clock.x,wind=clock.y;
 float move=fixedCell.a;
 vec2 seed=vec2(sin(37.*q.x+9.13*q.y),cos(23.*q.y-11.29*q.x));
 float gustTime=t-.0261*seed.x+.0352*seed.y;
 vec2 wave=waves(q, gustTime,seed.x*.26+seed.y*.3);
 vec2 flutter=vec2(sin(26.2*q.y+23.17*q.x+9.*t),cos(13.7*q.y-28.3*q.x+7.*t));
 vec2 sway=wind*(wave*2.61+flutter*.70)*(1.+.51*seed.y);
 vec2 body=vec2(0.);
 for(int i=0;i<4;i++){
  vec4 h=touches[i];if(h.w<=0.)continue;
  vec2 d=(viewUV-h.xy)*vec2(1.777,1.);
  float r=length(d),dt=h.z-r*.87;
  if(dt>0.&&r<.6)body+=vec2(d.x+.05,d.y*.63)*sin(10.2*dt)*exp2(-dt*3.5-r*r*19.8)*51.;
 }
 vec2 unit=vec2(1./1440.,1./810.);
 vec2 delta=(sway+body+look*vec2(2.1,1.6))*move;
 vec2 P=e-delta*unit;
 vec3 c=texture(env,P).rgb;
 vec3 low=textureLod(env,P,2.4).rgb;
 vec3 soft=textureLod(env,P,5.6).rgb;
 float l=dot(c,lum);
 float blue=smoothstep(.00,.13,c.b-.81*c.g)*smoothstep(.035,.245,c.b-c.r);
 float green=smoothstep(.005,.133,c.g-.38*c.b-.54*c.r);
 float haze=smoothstep(.13,.48,dot(soft,lum));
 float far=smoothstep(.04,.22,soft.b-soft.r)*smoothstep(.26,.56,soft.b);
 c=mix(c,low,.033*far+.018*green);
 vec2 d=waves(q,t-.1131,.27);
 vec2 cp=e-(vec2(4.,-2.7)+d*vec2(6.5,4.2)*wind+body*.71)*unit;
 vec3 occlusion=textureLod(env,cp,3.9).rgb;
 vec3 shade=textureLod(env,cp+.012*vec2(-1.,1.137),5.15).rgb;
 float light=dot(occlusion,lum)-dot(fixedCell.rgb,lum);
 float ambient=dot(shade,lum);
 float exposure=(.379*light+.077*(ambient-.19))*(1.-blue*.80)*(.21+.79*green);
 float dappling=dot(d,vec2(.036,.027))*(.45+1.17*green)*move*wind;
 vec3 lightColor=vec3(1.,.949,.726);
 c+=lightColor*(clamp(exposure,-.16,.18)+dappling)*(.175+.855*l);
 c+=vec3(.85,.946,.65)*(.087*haze)*smoothstep(.064,.524,soft.g)*(.74+.26*green);
 c+=vec3(.023,.035,.039)*bump(q,vec2(.855,.219),vec2(.236,.457))*(.23+.77*haze);
 c*=1.-.087*smoothstep(.368,.736,length(q-.5));
 color=vec4(c,1.);
}`;

const bladeVertex=`#version 300 es
precision highp float;
precision highp sampler2D;
layout(location=0) in vec4 A;
layout(location=1) in vec4 B;
layout(location=2) in vec4 C;
layout(location=3) in vec4 D;
uniform sampler2D env;
uniform vec2 ratio,look;
uniform vec4 clock;
uniform vec4 touches[4];
out vec2 local;
flat out vec4 shade;
flat out vec4 shape;
flat out vec4 dye;
const vec2 size=vec2(1440.,810.);
const vec3 lum=vec3(.2126,.7152,.0722);
float sat(float a){return clamp(a,0.,1.);}
vec2 bend(vec2 pixel,float compliance,float delay,vec2 base){
 vec2 q=pixel/size;
 vec2 d=(pixel-base)/size;
 float t=clock.x-.31415926536*delay;
 float p=q.x*7.74+q.y*2.32;
 float wind=.799+.19*sin(2.*t-3.3*q.x+.77)+.16*sin(3.*t-q.y*1.47);
 vec2 drift=vec2(sin(3.*t-p)+.51*sin(5.*t-1.62*p+1.36)+.22*cos(9.*t-16.719*q.x+2.83*q.y),
                 .478*cos(4.*t-2.1*p)+.278*cos(6.*t-q.x*5.387+q.y*6.12));
 vec2 hit=vec2(0.);
 for(int i=0;i<4;i++){
  vec4 h=touches[i];if(h.w<=0.)continue;
  vec2 a=((q-.5)/ratio+.5-h.xy)*vec2(1.777777,1.);
  float r=length(a),dt=h.z-r*.82-delay*.18;
  if(dt>0.&&r<.6)hit+=vec2(a.x+.029,a.y*.70)*sin(10.2*dt)*exp2(-dt*3.5-r*r*19.8)*38.;
 }
 vec2 shift=wind*drift*clock.y*vec2(7.34,6.9)+hit;
 return pixel+compliance*(shift+vec2(-d.y,d.x)*sin(3.*t-p)*22.*clock.y)+look*C.w*vec2(4.34,3.65);
}
void main(){
 int i=gl_VertexID;vec2 corner=vec2(float((i==1||i==2||i==4)?1:0),float(i<2||i==5?0:1));
 bool wood=C.z<0.;
 vec2 a=bend(A.xy,B.x,B.y,D.xy);
 vec2 b=bend(A.zw,B.z,B.w,D.xy);
 vec2 vec=b-a;
 float len=max(.1,length(vec));
 float phase=D.z;
 float clockL=clock.x-.31415926536*B.y;
 float rhythm=floor(1.5+1.38*sin(phase*2.227))-1.;
 float flap=sin((7.+rhythm)*clockL+phase)+.415*sin((12.+rhythm)*clockL+phase*1.59)+.231*sin((17.+rhythm)*clockL+phase*3.17);
 float twist=sin(clockL*(7.-rhythm)+phase*1.12)+.43*cos((13.-rhythm)*clockL+phase*2.8);
 float angle=wood?0.:clock.y*(flap*.119+twist*.035)*(.84+B.y*.32);
 float ct=cos(angle),st=sin(angle);
 vec2 along=mat2(ct,st,-st,ct)*vec/len;
 vec2 perp=vec2(-along.y,along.x);
 float width=wood?mix(C.x,C.y,corner.x):C.x*(.36+.64*abs(cos(C.y+.39*twist*clock.y)));
 float blur=wood?.26:max(.25,(C.w-1.06)*1.89)+.335*max(0.,1.-C.w);
 float stroke=max(1.26*810./clock.w,blur);
 float delta=stroke*1.21;
 float ly=width+(wood?0.:.245*width)+delta;
 float lx=mix(-delta,len+delta,corner.x);
 vec2 l=vec2(lx,(2.*corner.y-1.)*ly);
 vec2 point=a+along*l.x+perp*l.y;
 vec2 uv=(point/size-.5)/ratio+.5;
 gl_Position=vec4(uv.x*2.-1.,1.-uv.y*2.,0.,1.);
 local=l;shape=vec4(len,max(C.x,.06),wood?C.y:width,wood?-.0001:1.);
 vec2 cut=((A.xy/size)+.018)/1.036;
 vec2 drift=vec2(cos(clock.x*3.-4.76*cut.x+2.12*cut.y),sin(clock.x*4.+2.68*cut.x-5.6*cut.y))*vec2(.008,.011)*clock.y;
 vec3 field=textureLod(env,cut+drift,5.35).rgb;
 vec3 light=textureLod(env,cut+drift*.69,3.65).rgb;
 float envL=dot(field,lum)*.58+dot(light,lum)*.42;
 float translucency=max(0.,C.z);
 float bright=sat(translucency*(.955+.423*envL)+.071*twist*clock.y*translucency+.063*flap*clock.y*translucency);
 float v=sin(phase*1.74+3.763);
 vec3 green=mix(vec3(.021,.066,.053),vec3(.077,.201,.107),smoothstep(.035,.34,bright));
 green=mix(green,vec3(.202,.389,.124),smoothstep(.274,.648,bright));
 green=mix(green,vec3(.613,.791,.213),smoothstep(.558,.90,bright));
 green=mix(green,vec3(.957,1.,.691),smoothstep(.82,1.28,bright));
 green*=vec3(.978+.11*v,1.+.057*v,.974+.058*v);
 green+=vec3(.020,.052,.061)*sat((field.b-.025)*1.69)*(.79-.49*bright);
 green+=vec3(.012,.021,.017)*min(.71,envL);
 vec3 bark=mix(vec3(.027,.059,.049),vec3(.096,.151,.097),sat(envL*1.64+D.w*.33));
 vec3 tint=wood?bark:green;
 float anchor=1.;
 if(D.x>1.&&D.x<1439.&&D.y>1.&&D.y<809.)anchor=smoothstep(.2,48.,distance(A.xy,D.xy));
 float veil=mix(.795,.983,smoothstep(.46,1.14,C.w));
 shade=vec4(tint,wood?.936*anchor*veil:mix(.968,.837,smoothstep(1.07,1.58,C.w))*veil);
 dye=vec4(phase,bright,blur,D.w);
}
`;
const bladeFragment=`#version 300 es
precision highp float;
in vec2 local;
flat in vec4 shade;
flat in vec4 shape;
flat in vec4 dye;
out vec4 color;
void main(){
 float x=clamp(local.x/shape.x,0.,1.),y=local.y;
 float margin=min(local.x,shape.x-local.x);
 float edge;
 vec3 c=shade.rgb;
 if(shape.w<0.){
  float width=mix(shape.y,shape.z,x);
  edge=min(width-abs(y),margin+.06);
  c*=.87+.23*smoothstep(-.73,.65,-y/max(width,.03));
 } else {
  float seed=dye.x;
  float u=sin(3.14159*x);
  float ray=u*(.24*sin(seed*1.14)+.086*cos(seed+.8)+.07*x);
  float bend=(.76+.35*sin(seed*.73))*(.93-x)*u*.26;
  float mid=(ray+bend)*shape.z;
  float s=(y-mid)/shape.z;
  float vein=abs(s);
  float k=sin(seed*3.66);
  float width=pow(max(u,.00001),.661+.12*k)*(1.23-.5*x);
  width*=1.+.018*sin(x*49.1+sign(s)*.93)*u+.014*sin(x*87.17+seed);
  edge=min((width-vein)*shape.z,margin);
  float halfLit=.866+.123*smoothstep(-.11,.055,s*(k>0.?-1.:1.));
  float tip=(.893+.136*x+.095*u);
  float ripple=.046*cos(14.35*x-2.47*s+seed)+.026*cos(24.6*x+5.1*s+2.4*seed);
  float veinSide=smoothstep(.88,1.,cos(42.05*x-3.3*vein+.614*sign(s)+seed));
  c*=halfLit*(tip+ripple)+.1*smoothstep(.44,.86,vein)+.055*veinSide;
  float mainVein=exp2(-vein*21.)*u;
  c+=vec3(.109,.129,.056)*mainVein*(.22+.82*dye.y);
  c+=vec3(.137,.142,.06)*pow(clamp(vein/max(width,.17),0.,1.),3.)*min(1.,u*4.)*(.12+.64*dye.y);
 }
 float aa=max(dye.z,.761*fwidth(edge));
 float a=smoothstep(-aa,aa,edge)*shade.a;
 if(shape.w>0.)a*=smoothstep(-.5,1.7,shape.z/aa);
 color=vec4(c,a);
}`;

registry.canopy=function(canvas){
 const image=window.TideAssets.canopy;
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:true});
 if(!gl)throw Error("Wind through the crown requires WebGL 2");
 const objects=[];
 const own=(v,del)=>{objects.push(()=>gl[del](v));return v};
 function program(vs,fs,uniforms){
  const p=own(gl.createProgram(),"deleteProgram");
  for(const [type,s] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
   const sh=gl.createShader(type);gl.shaderSource(sh,s);gl.compileShader(sh);
   if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error("canopy "+gl.getShaderInfoLog(sh));
   gl.attachShader(p,sh);gl.deleteShader(sh);
  }
  gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  const a={p};for(const u of uniforms.split(' '))a[u]=gl.getUniformLocation(p,u);return a;
 }
 function bind(t,n=0){gl.activeTexture(gl.TEXTURE0+n);gl.bindTexture(gl.TEXTURE_2D,t)}
 function texture(mip=true){
  const t=own(gl.createTexture(),"deleteTexture");bind(t);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t;
 }
 const deck=own(gl.createVertexArray(),"deleteVertexArray"),target=own(gl.createFramebuffer(),"deleteFramebuffer");
 const paint=program(full,environment,'raw'),show=program(full,reveal,'env ratio look clock touches[0]');
 gl.bindVertexArray(deck);gl.disable(gl.CULL_FACE);gl.disable(gl.DEPTH_TEST);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.BLEND);
 gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
 const sky=texture();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);gl.generateMipmap(gl.TEXTURE_2D);
 const env=texture(),W=Math.min(3968,gl.getParameter(gl.MAX_TEXTURE_SIZE)),H=Math.round(W*9/16);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
 gl.bindFramebuffer(gl.FRAMEBUFFER,target);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,env,0);
 gl.viewport(0,0,W,H);gl.useProgram(paint.p);bind(sky);gl.uniform1i(paint.raw,0);gl.drawArrays(gl.TRIANGLES,0,3);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(env);gl.generateMipmap(gl.TEXTURE_2D);

 const foliageProgram=program(bladeVertex,bladeFragment,'env clock look ratio touches[0]');
 const leafDeck=own(gl.createVertexArray(),"deleteVertexArray"),leafBuffer=own(gl.createBuffer(),"deleteBuffer");
 gl.bindVertexArray(leafDeck);gl.bindBuffer(gl.ARRAY_BUFFER,leafBuffer);
 const blades=[];
 {
 let seed=144115;
 function rng(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 const range=(a,b)=>a+rng()*(b-a);
 const {cos,sin,PI,hypot}=Math;
 function root(x,y,z,base,light){return{x,y,z,base,light,px:x,py:y,m:.0,d:range(.025,.37)}}
 function point(a,heading,len,spring=.0032){
  return{...a,x:a.x+len*cos(heading),y:a.y+len*sin(heading),m:a.m+len*spring,d:a.d+len*.00269};
 }
 function stem(a,b,r,s){
  blades.push(a.x,a.y,b.x,b.y,a.m,a.d,b.m,b.d,r,s,-1,a.z,a.px,a.py,range(0,6.28),a.light);
 }
 function blade(a,angle,len,r,sun){
  const b=point(a,angle,len,.0023);
  blades.push(a.x,a.y,b.x,b.y,a.m,a.d,b.m,b.d,r,range(-1.5,1.5),sun,a.z,a.px,a.py,range(0,6.28),sun);
 }
 function fan(a,heading,scale,light,fall){
  const n=Math.floor(range(4.35,8.25));
  let p=a;
  let angle=heading,spread=range(.76,1.44),curl=range(-.27,.27);
  const degree=range(.79,1.25),lit=range(.745,1.09);
  let side=rng()<.5?1:-1;
  for(let i=0;i<n;i++){
   let k=(i+.55)/n;
   angle+=curl/n+fall*cos(angle)*.053+range(-.085,.085);
   const b=point(p,angle,scale*range(2.1,3.45),.007);
   stem(p,b,scale*(.252-.156*k),scale*(.224-.171*k));
   let leafLen=scale*range(6.8,11.71)*degree*(1.27-.55*k);
   const shine=range(.74,1.22)*lit*light*(.94+.206*k);
   let leaflet=angle+side*spread*(1.06-.36*k)+range(-.217,.149);
   leaflet+=fall*cos(leaflet)*.195;
   blade(b,leaflet,leafLen,leafLen*range(.105,.182),shine);
   if(rng()<.746) {
    let off=angle-side*(spread-.092)*(1.09-.32*k)+range(-.138,.21);
    off+=fall*cos(off)*.253;
    blade(b,off,leafLen*range(.7,1.115),leafLen*range(.098,.167),shine*range(.712,1.162));
   }
   side=-side;p=b;
  }
  let end=scale*range(6.92,12.1);
  blade(p,angle+range(-.29,.29),end,end*range(.095,.193),lit*light*range(.79,1.3));
 }
 function spray(start,heading,len,scale,sun,fall){
  let a=start;
  const n=Math.floor(range(4.2,7.4)),turn=range(-.44,.45);
  const density=range(.78,1.02);
  let base=heading,side=rng()<.52?1:-1;
  for(let i=0;i<n;i++){
   const q=(i+.5)/n;
   base+=turn/n+range(-.136,.133)+fall*cos(base)*.035;
   const b=point(a,base,len/n*range(.71,1.27),.00435);
   stem(a,b,(.67-.431*q)*scale,(.62-.454*q)*scale);
   if(rng()<density||i===n-1){
    let direction=base+side*range(.599,1.25)+range(-.15,.15);
    direction+=fall*.157*cos(direction);
    fan(b,direction,scale*range(.69,1.16),sun*range(.64,1.2),fall);
   }
   a=b;side=-side;
  }
  fan(a,base+range(-.186,.165),scale*range(.78,1.23),sun*range(.76,1.08),fall);
 }
 function limb(x,y,heading,len,r,scale,z,sun,curve,fall,density=1,depth=0,parent=null){
  let a=parent||root(x,y,z,scale,sun),angle=heading;
  const steps=Math.max(4,Math.floor(len/(14.5*scale))),sign=rng()<.5?-1:1;
  let side=sign;
  for(let i=0;i<steps;i++){
   const q=(i+.33)/steps;
   angle+=curve/steps+range(-.108,.108)+.029*fall*cos(angle);
   const b=point(a,angle,len/steps*range(.784,1.203),.00213);
   stem(a,b,r*(1.-q*.851),r*(1.-(q+.91/steps)*.851));
   if(q>.11&&rng()<density){
    let direction=angle+side*range(.56,1.38);
    const section=scale*range(34.,65.)*(1.25-.35*q);
    const L=sun*(.77+.27*q)*range(.781,1.26);
    if(!depth&&rng()<.163&&q<.73){
     limb(b.x,b.y,direction,section*range(1.29,1.77),r*.34,scale*.78,z,L,curve*range(.19,1.22),fall,.83,1,b);
    }else spray(b,direction,section,scale*range(.77,1.06),L,fall);
    side=-side;
   }
   a=b;
  }
  spray(a,angle,scale*35.,scale*.91,sun*1.1,fall);
 }
 // Distant leaves framing the opening, drawn before the greener, near-side boughs.
 limb(-19,333,-.22,169,1.75,.73,.49,.238,.48,1.24,.84);
 limb(397,242,2.25,190,1.97,.79,.57,.26,.39,.84,.78);
 limb(313,171,1.46,114,1.51,.63,.49,.232,.69,1.18,.89);
 limb(173,594,-.64,166,1.97,.68,.52,.452,.38,.2,.93);
 limb(51,585,-1.,126,1.6,.76,.53,.484,.12,.43,.86);
 limb(407,591,-1.96,115,1.58,.74,.57,.437,.39,1.,.93);
 limb(92,511,-.77,134,1.47,.66,.61,.5,.73,.18,.88);
 limb(533,286,-.57,146,1.51,.74,.62,.274,-.6,.45,.83);
 limb(474,129,-.77,159,1.58,.72,.56,.26,-.4,1.2,.92);
 limb(875,256,-.69,219,2.1,.73,.62,.38,-.36,1.3,.72);
 limb(957,371,-.61,161,1.3,.69,.61,.681,.59,1.22,.77);
 limb(1445,136,2.67,226,1.98,.73,.58,.64,.32,1.18,.76);
 limb(1376,628,-1.7,154,1.92,.69,.57,.54,-.262,1.09,.81);
 limb(1495,734,-2.6,226,2.19,.84,.81,.535,-.57,.67,.83);
 // Organic clusters follow the light seen behind the photo, leaving the trunk clear.
 limb(-17,22,.42,206,3.76,1.41,1.12,.287,.35,1.11,.95);
 limb(295,-41,1.39,165,2.75,1.16,.975,.231,.46,1.24,.97);
 limb(514,312,2.55,171,2.06,1.14,1.01,.342,-.08,.83,.88);
 limb(500,564,-2.33,135,2.58,1.11,.83,.237,-.74,.79,.92);
 limb(415,726,-1.88,146,2.12,.901,.93,.245,.64,.75,.77);
 limb(472,602,-.14,160,2.47,1.12,.98,.32,-.82,1.12,.89);
 limb(720,192,2.17,162,2.37,1.23,.84,.292,.493,.92,.94);
 limb(597,548,2.147,191,2.93,1.19,1.05,.316,.436,.89,.93);
 limb(724,493,-.75,137,1.36,.82,.91,.389,.97,1.,.64);
 limb(998,-37,.997,121,2.81,1.25,.914,.374,-.52,1.12,.95);
 limb(1356,-16,2.81,230,3.24,1.32,1.12,.614,-.69,1.22,.96);
 limb(1461,300,2.09,89,2.12,1.144,1.04,.411,.36,.81,.86);
 limb(1454,619,2.9,161,2.64,1.245,1.02,.543,-.36,1.1,.82);
 limb(1267,724,2.79,167,2.53,1.12,.99,.567,.19,.91,.862);
 limb(1372,806,-2.83,237,3.02,1.36,1.03,.477,-.616,.94,.91);
 limb(1455,701,2.27,205,3.12,1.48,1.29,.39,.56,1.,.955);
 // Shallow-focus tips enter from outside the frame.
 limb(-52,696,-.239,217,4.386,1.87,1.72,.279,-.728,.917,1.);
 limb(-11,-46,.31,178,3.23,1.77,1.71,.147,.86,1.,.86);
 limb(1530,77,2.711,192,4.28,1.83,1.63,.275,-.38,1.,.92);
 }
 const leafCount=blades.length/16;
 gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(blades),gl.STATIC_DRAW);
 blades.length=0;
 for(let k=0;k<4;k++){gl.enableVertexAttribArray(k);gl.vertexAttribPointer(k,4,gl.FLOAT,false,64,k*16);gl.vertexAttribDivisor(k,1)}
 gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);

 let dead=false;
 function render({t=0,dt=0,x=0,y=0,wind=1,depth=1,taps=[]}={}){
  if(dead||!canvas.width||!canvas.height)return;
  // Wrap on the CPU before converting to float, avoiding long-run phase drift.
  t=((t%20+20)%20)*Math.PI*.1;
  let w=canvas.width,h=canvas.height,r=(w/h)/(16/9),rx=Math.min(1,r),ry=Math.min(1,1/r);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);gl.bindVertexArray(deck);gl.useProgram(show.p);
  bind(env);gl.uniform1i(show.env,0);gl.uniform2f(show.ratio,rx,ry);
  
  const travel=Math.min(2,Math.max(0,Number.isFinite(depth)?depth:1)),power=Math.min(2,Math.max(0,Number.isFinite(wind)?wind:1));
  const cx=Math.min(1,Math.max(-1,x))*travel,cy=Math.min(1,Math.max(-1,y))*travel;
  const touch=new Float32Array(16);
  let j=0;for(let i=taps.length-1;i>=0&&j<16;i--){
   const p=taps[i];if(!p||!Number.isFinite(p.age)||p.age<0||p.age>3.6)continue;
   touch[j++]=p.x;touch[j++]=p.y;touch[j++]=p.age;touch[j++]=1;
  }
  gl.uniform2f(show.look,cx,cy);gl.uniform4f(show.clock,t,power,w,h);gl.uniform4fv(show['touches[0]'],touch);
  gl.drawArrays(gl.TRIANGLES,0,3);
  
  gl.useProgram(foliageProgram.p);gl.bindVertexArray(leafDeck);
  gl.uniform1i(foliageProgram.env,0);gl.uniform2f(foliageProgram.ratio,rx,ry);
  gl.uniform2f(foliageProgram.look,cx,cy);gl.uniform4f(foliageProgram.clock,t,power,w,h);
  gl.uniform4fv(foliageProgram['touches[0]'],touch);
  gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArraysInstanced(gl.TRIANGLES,0,6,leafCount);
  gl.disable(gl.BLEND);

  gl.bindVertexArray(null);
 }
 return{render,dispose(){if(dead)return;dead=true;gl.bindVertexArray(null);gl.useProgram(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);while(objects.length)objects.pop()();}};
};
})();

;
(() => {
  'use strict';
  const scenes = window.TideCloseScenes = window.TideCloseScenes || {};

  // All measurements in the upright 1284 x 2778 photograph. The patch near
  // the tip of the opening is the only material above the main rectangle.
  function interior(image) {
    const c = document.createElement('canvas');
    c.width = 1248; c.height = 2414;
    const g = c.getContext('2d', {alpha:false,willReadFrequently:true});
    const a = (image.naturalWidth || image.width)/1284, b = (image.naturalHeight || image.height)/2778;
    function copy(x,y,w,h,i,j){g.drawImage(image,x*a,y*b,w*a,h*b,i,j,w,h);}
    copy(18,120,1248,2336,0,78);
    // Continue the dark stone into both upper corners with the lower wall.
    g.save(); g.translate(0,78); g.scale(1,-1);
    copy(18,120,1248,78,0,0); g.restore();
    copy(364,42,528,78,346,0);
    // Alpha stores distance to land (source pixels). An inward scan
    // follows the unpainted horizon and the actual serrated, dark stone.
    // Under the ledges, trace the waterline independently of its reflection.
    const data=g.getImageData(0,0,1248,2414).data;
    c.width=c.height=1;
    const L=[[900,159],[919,150],[927,156],[933,160],[944,165],[958,164],[969,168],[985,166],[1000,171],[1017,171],[1030,165],[1036,161],[1047,167],[1051,163],[1060,158],[1074,139],[1088,115],[1101,83],[1118,23],[1130,18],[2050,18],[2130,30],[2180,58],[2240,88],[2300,103],[2456,172]];
    const R=[[900,1010],[942,1056],[974,1062],[999,1073],[1013,1081],[1023,1083],[1041,1077],[1045,1070],[1064,1068],[1079,1060],[1099,1052],[1124,1054],[1140,1042],[1166,1039],[1183,1051],[1202,1066],[1214,1085],[1238,1083],[1258,1077],[1282,1078],[1296,1082],[1314,1075],[1341,1067],[1358,1076],[1371,1079],[1397,1104],[1421,1126],[1470,1117],[1510,1114],[1550,1110],[1580,1113],[1604,1133],[1645,1182],[1670,1212],[1700,1249],[1800,1212],[1870,1200],[1960,1183],[2020,1173],[2075,1178],[2180,1120],[2290,1015],[2380,959],[2456,833]];
    function line(rows,y) {
      let i=1;while(i<rows.length-1&&y>rows[i][0])++i;
      const [y0,x0]=rows[i-1],[y1,x1]=rows[i];return x0+(x1-x0)*(y-y0)/(y1-y0);
    }
    let left=417,right=829;
    for(let j=0;j<2414;j++) {
      const y=42+j,base=j*1248*4;
      if(y<302){for(let i=0;i<1248;++i)data[base+i*4+3]=0;continue;}
      function find(direction){
        let bad=0;
        for(let x=600;x>=20&&x<=1263;x+=direction){
          const k=base+(x-18)*4;
          const isSea=data[k+2]>(y<460?153:y<760?130:117)&&data[k+1]>(y<540?110:88);
          bad=isSea?0:bad+1;
          if(bad>=4)return x-direction*4;
        }
        return direction<0?18:1265;
      }
      left=y<909?find(-1):line(L,y);right=y<1008?find(1):line(R,y);
      for(let x=18;x<1266;++x){
        const k=base+(x-18)*4;
        data[k+3]=Math.max(0,Math.min(255,(Math.min(x-left,right-x,y-301)-1)*3.5));
      }
    }
    return new Uint8Array(data.buffer);
  }
  // Material detail comes from an unobstructed strip of the same sea.
  // Separate the two fine spatial bands from illumination and crossfade
  // opposite margins, so the detail can move without a visible tile edge.
  function ripples(source) {
    const W=464,H=536,blend=72;
    const atlas=new Uint8Array(W*H*2),stride=1249;
    const integral=new Float64Array(1249*1400);
    for(let y=0;y<1397;y++){
      let total=0.;
      for(let x=0;x<1248;x++) {
        const k=4*(y*1248+x);total+=source[k+1]*.61+source[k+2]*.32+source[k]*.07;
        integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+total;
      }
    }
    function mean(x,y,r){
      const l=x-r,t=y-r,b=y+r+1,h=x+r+1;
      return (integral[b*stride+h]+integral[t*stride+l]-integral[t*stride+h]-integral[b*stride+l])/((2*r+1)**2);
    }
    function scale(u){u=Math.min(1,u/blend);return u*u*(3.-2.*u);}
    for(let y=0;y<H;++y)for(let x=0;x<W;++x) {
      let ca=0,cb=0;
      const tx=scale(x),ty=scale(y);
      for(let iy=0;iy<2;++iy)for(let ix=0;ix<2;++ix) {
        const a=(ix?1.-tx:tx)*(iy?1.-ty:ty); if(a===0)continue;
        const i=278+x+ix*W,j=583+y+iy*H;
        const m=mean(i,j,0),narrow=mean(i,j,2),wide=mean(i,j,12);
        ca+=(m-wide)*a; cb+=(m-narrow)*a;
      }
      const idx=2*(y*W+x);
      atlas[idx]=Math.round(Math.min(255,Math.max(0,127.5+ca*5.75)));
      atlas[idx+1]=Math.round(Math.min(255,Math.max(0,127.5+cb*9.12)));
    }
    return atlas;
  }
  const VERT = `#version 300 es
    out vec2 uv;
    void main() {
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=vec2(p.x,1.-p.y); gl_Position=vec4(2.*p-1.,0.,1.);
    }`;
  // A periodic patch of deep-water waves evaluated once per frame. Each
  // mode travels at sqrt(g/k), with the capillary correction at short scales.
  const SPECTRUM=`#version 300 es
    precision highp float;
    in vec2 uv;
    out vec4 outPixel;
    uniform vec4 phases[42];
    void main(){
      vec2 p=vec2(uv.x,1.-uv.y);
      vec4 sea=vec4(0.);
      for(int j=0;j<42;j++) {
        vec4 m=phases[j];float q=dot(p,m.xy)+m.w;
        float k=length(m.xy);float h=sin(q)*m.z;
        sea.xy+=m.xy/k*(cos(q)*m.z);
        sea.z+=h*31./k; sea.w+=h*k/53.;
      }
      outPixel=clamp(.5+.32*sea,0.,1.);
    }`;
  function spectrum(){
    let state=742938;
    function random(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;}
    const modes=[],T=Math.PI*2;
    for(let i=0;i<42;++i) {
      const a=(random()-.5)*(i%3===1?2.85:1.75)+(i%8===4?Math.PI:.11);
      const n=2.3+random()**1.39*15.65;
      const u=T*Math.round(n*Math.sin(a)),v=T*Math.round(n*Math.cos(a));
      const k=Math.hypot(u,v)/11.8, speed=Math.sqrt(9.81*k+.000074*k*k*k);
      const strength=(.088+.077*random())*Math.pow(Math.max(.6,k/4.6),-.23);
      const initial=random()*T,omega=speed*(.30+.018*random());
      // The nearest positive harmonic closes the film at 20 seconds. All
      // modes continue to travel through the boundary in the same direction.
      modes.push([u,v,strength,initial,Math.max(1,Math.round(20*omega/T))*T/20]);
    }
    return modes;
  }
  const FRAG = `#version 300 es
    precision highp float;
    precision highp sampler3D;
    in vec2 uv;
    out vec4 outPixel;
    uniform vec2 size, look;
    uniform float t, wind;
    uniform vec3 tap[5];
    uniform sampler2D plate, swell, facets;
    vec3 pic(vec2 p,float lod){
      return textureLod(plate,clamp((p-vec2(18.,42.))/vec2(1248.,2414.),vec2(.00045),vec2(.99955)),lod).rgb;
    }
    vec2 photograph(vec2 xy) {
      float y=xy.y;
      float q=(xy.x-.5);
      float w=1870.-270.*smoothstep(.21,.53,y)-70.*smoothstep(.5,.92,y);
      float margin=abs(q)*w;
      margin=min(margin,480.)+150.*(1.-exp(-max(margin-480.,0.)/150.));
      float h=y-.033;
      return vec2(642.+sign(q)*margin,43.+h*(1655.+690.*h));
    }
    const mat2 turn=mat2(.849608,.527415,-.527415,.849608);
    float sat(float z){return clamp(z,0.,1.);}
    float gx(float v){return exp(-v*v);}
    vec4 field(vec2 p,float level) {
      return textureLod(swell,p,max(0.,level))-.5;
    }
    // Intersection of a camera ray with the local sea plane, in metres.
    vec2 plane(vec2 xy) {
      return vec2((xy.x-.5)*1.77778,1.028)*(7.35/max(.01,xy.y-.178+.055));
    }
    vec3 ocean(vec2 xy,vec2 photo,float room,vec3 base) {
      float depth=max(.001,xy.y-.178);
      float inshore=smoothstep(.12,.64,depth), apron=smoothstep(.12,.57,xy.y);
      float shelter=sat(.45+wind*.55);
      float steep=clamp(.60+.4*wind,.43,1.45);
      float gap=smoothstep(.012,.44,room);
      float edge=smoothstep(0.,.082,room);
      vec2 P=plane(xy)+look*vec2(.21,.085);
      vec2 coord=P*vec2(.73,1.16)/11.8;
      float lod=log2(416.*7.35/(size.y*11.8*(depth+.055)*(depth+.055)))-.28;
      vec4 a=field(coord,lod);
      vec2 q=coord+.027*vec2(a.x,a.z);
      float cycle=.05*t,angle=6.28318530718*cycle;
      vec4 b=field(turn*q*2.12+vec2(.366,.014+.015*a.x),lod+1.03);
      vec4 c=field(transpose(turn)*(q*4.53+.034*b.yz)+vec2(-cycle,.377),lod+2.17);
      vec4 d=field(turn*(q*9.58+.077*c.xz)-vec2(.718,-cycle),lod+3.22);
      vec4 e=field((q+.009*b.zx)*19.41+vec2(cycle,cycle),lod+4.28);
      // Capillary facets remain resolved across the narrow horizon.
      vec2 fine=vec2((xy.x-.5)*14.55,log(depth+.074)*5.15);
      vec4 f=field(fine+vec2(cycle,cycle)+.067*d.xy+.105*b.zx,log2(15100./size.y)-2.57);
      float height=a.z*.71+b.z*.31+c.z*.17;
      float ax=xy.x-.47;
      vec2 rf=vec2((xy.x-.47)*3.38*(.505+.67/(.466+depth))+.014*sin(11.4*xy.y+2.3*xy.x),
                   log(depth+.126)*1.34+.113*ax+.0315*sin(ax*8.37+depth*4.08)+.014*sin(ax*18.35-depth*11.47));
      vec2 pulse=vec2(.031*a.x+.034*b.z,.009*a.z+.007*b.x+.0031*d.x);
      float flod=max(0.,log2(950./size.y)-.49*inshore);
      vec2 streak=textureLod(facets,rf+vec2(cycle,-.024*sin(angle))+pulse,flod).xy-.5;
      vec2 grit=textureLod(facets,vec2(-1.78,1.55)*rf+vec2(.137,.312)+vec2(-cycle,cycle)-.65*pulse,flod+.23).xy-.5;
      float grain=.42*streak.x+.25*streak.y+.275*grit.x+.147*grit.y;
      vec2 tilt=steep*(a.xy*.325+transpose(turn)*b.xy*.273+turn*c.xy*.239+transpose(turn)*d.xy*.202+e.xy*.15+f.xy*.113);
      tilt.y+=.12*grain;tilt.x+=.072*grit.y;
      float bend=0.;
      for(int i=0;i<5;i++) {
        vec3 hit=tap[i];
        if(hit.z<0.||hit.z>3.4||hit.y<.181)continue;
        vec2 delta=P-plane(hit.xy)-look*vec2(.21,.085);
        float r=max(.001,length(delta));
        float k=clamp(1.9/(hit.y-.09),2.15,6.1);
        float dr=r-k*hit.z;
        float env=exp(-1.21*hit.z)*gx(dr/(.52+.33*hit.z));
        float pulse=cos(18.*dr+2.14*r)*env;
        tilt+=.224*pulse*delta/r;
        bend+=pulse*.36;
        height+=.163*env*sin(dr*18.);
      }
      float near=smoothstep(.014,.225,depth);
      vec2 slope=tilt*vec2(1.12,.94);
      vec3 V=normalize(vec3(-P.x,7.35,-P.y));
      vec3 N=normalize(vec3(-slope.x,1.,-slope.y));
      vec3 R=reflect(-V,N);
      float nv=clamp(dot(N,V),0.,1.);
      float fresnel=.021+.979*pow(1.-nv,5.);
      // The long-wave reflection and the refracted shoal have different
      // parallax and distortion. Both are bounded by the measured waterline.
      vec2 wr=(vec2(tilt.x,tilt.y)*vec2(117.,107.)+vec2(12.*height,-24.*height));
      wr*=mix(.17,1.,inshore)*smoothstep(.005,.34,room)*near;
      vec2 bedp=photo+wr*.72+look*vec2(4.1,2.5)*gap;
      float level=mix(1.55,3.65,near)*smoothstep(.002,.30,room);
      vec3 bed=pic(bedp,level);
      vec3 blue=pic(photo+wr*.96,level+.86);
      float openWater=smoothstep(.041,.259,blue.g);
      float blueCore=smoothstep(.25,.56,bed.g-.45*bed.r)*smoothstep(.52,.78,xy.y);
      float skyHole=smoothstep(.15,.44,blue.g-.24*blue.r)*smoothstep(.11,.52,blue.b);
      // Use the submerged colour plate for transmission, removing fixed
      // solar highlights before applying the changing specular term.
      vec3 textureColor=pic(photo+.55*wr,level*.39);
      vec3 small=clamp(textureColor-bed,vec3(-.083),vec3(.070));
      vec3 col=bed+.56*small;
      float reflection=.49-R.y;
      float fracture=a.y*.17+b.w*.24+c.y*.32+d.y*.28+e.y*.212+f.y*.24;
      float dif=(.164*reflection+.24*fracture+.048*height+.17*tilt.x-.037);
      vec3 cool=mix(vec3(.068,.14,.22),vec3(.45,.67,.86),openWater);
      float brightRock=smoothstep(.056,.41,.623*blue.g+.377*blue.b);
      float glancing=smoothstep(.025,.28,depth)*(1.-.32*inshore);
      vec3 sty=mix(vec3(.11,.25,.389),vec3(.55,.766,.899),smoothstep(.01,.38,bed.g));
      float dx=abs(tilt.y)*2.+abs(tilt.x);
      col+=cool*(dif-.105*(.49-nv))*glancing*steep*.53;
      vec3 silverFilm=mix(vec3(.062,.137,.207),vec3(.386,.488,.531),brightRock);
      float veil=smoothstep(.041,.224,depth)*(.78+.21*near)*(.92-.23*blueCore);
      col+=silverFilm*grain*veil*(.284+.144*steep);
      col+=silverFilm*(.034*smoothstep(.055,.156,grain+.082*b.w)-.003)*veil;
      col+=sty*fracture*(.083+.035*near)*smoothstep(.018,.19,depth);
      col*=1.+.045*height+.11*bend+.041*fracture;
      col+=vec3(.36,.59,.67)*(.029+.027*skyHole)*(fresnel-.93*pow(1.-max(.0,V.y),5.))*near;
      // A narrow strip of the reflected opening crosses the very dark water.
      float cave=(1.-smoothstep(.04,.19,bed.g))*inshore;
      float strip=smoothstep(.142,.273,fracture+tilt.x+.031*height);
      col+=cave*vec3(.068,.143,.212)*strip*sat(bed.b*5.6);
      col+=vec3(.083,.124,.151)*max(0.,dx-.19)*cave*brightRock;
      float caustic=abs(.68*a.w+.63*b.w+.47*c.w+.168*d.w-.068);
      float focus=exp(-caustic*24.);
      float light=.68+.32*sin(3.*angle+.4*P.y+6.1*a.z);
      col+=vec3(.015,.037,.034)*blueCore*(focus*light+height+.144);
      col+=vec3(.056,.092,.083)*blueCore*max(0.,-.47*b.w-.65*a.w+.43*c.w);
      vec3 S=normalize(vec3(-.309,.675,1.));
      vec3 glintN=normalize(vec3(-(tilt.x+.052*f.x),1.,-(tilt.y+.058*f.y)));
      vec3 ray=reflect(-V,glintN);
      float sun=max(0.,dot(ray,S));
      float hot=pow(sun,7350.)*1.38+pow(sun,780.)*.129+pow(sun,92.)*.007;
      float flare=pow(max(0.,dot(ray,normalize(vec3(.292,.496,1.)))),3600.)*.73;
      float silver=smoothstep(.139,.361,fracture+.31*e.y+.173*f.z)*.087;
      float surf=exp(-abs(room)*8.45)*smoothstep(.37,.55,xy.y)*smoothstep(.13,.32,bed.g);
      float sparkle=(hot+.56*flare+silver)*smoothstep(.011,.24,depth)*(.37+.72*brightRock)*clamp(.81+.56*b.z-.83*a.x+.73*c.w,.28,1.26);
      col+=vec3(1.,.992,.958)*sparkle;
      col+=surf*vec3(.51,.68,.68)*sat(1.52*(c.w+d.y+b.y)+.16);
      col=mix(base,col,edge*smoothstep(.002,.041,depth));
      return clamp(col,0.,1.);
    }
    void main() {
      vec2 xy=uv+look*vec2(.0049,.0043);
      vec2 p=photograph(xy);
      vec3 rock=pic(p,0.);
      float dist=textureLod(plate,clamp((p-vec2(18.,42.))/vec2(1248.,2414.),vec2(0.),vec2(1.)),0.).a;
      if(dist>.0001)rock=ocean(xy,p,dist,rock);
      else{
        vec3 sharp=rock-pic(p,1.74);
        rock+=.31*sharp;
      }
      if(p.y<43.) {
        vec2 r=vec2(p.x*.21+98.,126.+abs(p.y-43.));
        rock=mix(.74*pic(r,0.),rock,smoothstep(22.,43.,p.y));
      }
      vec2 fg=uv+look*vec2(.013,.009);
      float left=1.-step(.5,fg.x), side=min(fg.x,1.-fg.x);
      float d=side-(left>.5?.147:.133)-.053*(.5-fg.y);
      float a=(left>.5?1.-fg.y:fg.y);
      float v=1005.+510.*a+24.*sin(fg.x*15.+.7);
      float u=1117.+smoothstep(1280.,1430.,v)*46.-d*635.;
      vec3 stone=pic(vec2(u,v),0.);
      float tr=smoothstep(-.062,.037,d);
      float shade=1.-smoothstep(.0,.28,side);
      rock*=1.-shade*.41;
      rock=mix(stone*(.62-.43*shade)+vec3(.005,.008,.009),rock,tr);
      float vignette=dot(xy-.5,xy-.5);
      vec3 tone=rock*(vec3(.999,1.,1.021)-vec3(.055,.036,.038)*vignette);
      outPixel=vec4(max(vec3(.004,.009,.015),tone),1.);
    }`;

  function open(canvas) {
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance',preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL 2 required for grotto.');
    const textures=[];
    function link(fragment) {
    const program = gl.createProgram();
    for(const [kind,source] of [[gl.VERTEX_SHADER,VERT],[gl.FRAGMENT_SHADER,fragment]]) {
      const obj=gl.createShader(kind);gl.shaderSource(obj,source);gl.compileShader(obj);
      if(!gl.getShaderParameter(obj,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(obj));
      gl.attachShader(program,obj);gl.deleteShader(obj);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    return program;
    }
    const program=link(FRAG),seaProgram=link(SPECTRUM),modes=spectrum();
    const N=416,coeff=new Float32Array(42*4);
    const phaseLoc=gl.getUniformLocation(seaProgram,'phases[0]');
    gl.useProgram(program);
    const loc=id=>gl.getUniformLocation(program,id);
    function upload(name,target,wrap,write) {
      const slot=textures.length, o=gl.createTexture();textures.push({o,target});
      gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(target,o);
      gl.texParameteri(target,gl.TEXTURE_WRAP_S,wrap);gl.texParameteri(target,gl.TEXTURE_WRAP_T,wrap);
      if(target===gl.TEXTURE_3D)gl.texParameteri(target,gl.TEXTURE_WRAP_R,wrap);
      gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      write(target);gl.generateMipmap(target);gl.uniform1i(loc(name),slot);
    }
    const source=interior(window.TideAssets.grotto);
    upload('plate',gl.TEXTURE_2D,gl.CLAMP_TO_EDGE,g=>gl.texImage2D(g,0,gl.RGBA8,1248,2414,0,gl.RGBA,gl.UNSIGNED_BYTE,source));
    upload('swell',gl.TEXTURE_2D,gl.REPEAT,g=>gl.texImage2D(g,0,gl.RGBA8,N,N,0,gl.RGBA,gl.UNSIGNED_BYTE,null));
    const fine=ripples(source);
    upload('facets',gl.TEXTURE_2D,gl.REPEAT,g=>gl.texImage2D(g,0,gl.RG8,464,536,0,gl.RG,gl.UNSIGNED_BYTE,fine));
    const target=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[1].o,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Grotto wave texture incomplete.');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const uni={size:loc('size'),t:loc('t'),look:loc('look'),wind:loc('wind'),tap:loc('tap[0]')};
    const rings=new Float32Array(15); let closed=false;
    return {
      render({t=0,dt=0,x=0,y=0,wind=1,depth=1,taps=[]}={}) {
        if(closed)return;
        t=((t%20)+20)%20;
        gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
        gl.disable(gl.SCISSOR_TEST);
        for(let k=0;k<42;++k) {
          const m=modes[k];coeff[k*4]=m[0];coeff[k*4+1]=m[1];coeff[k*4+2]=m[2];
          coeff[k*4+3]=m[3]+(m[4]*t)%(Math.PI*2);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,target);gl.viewport(0,0,N,N);gl.useProgram(seaProgram);
        gl.uniform4fv(phaseLoc,coeff);gl.drawArrays(gl.TRIANGLES,0,3);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,textures[1].o);gl.generateMipmap(gl.TEXTURE_2D);
        gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);
        for(let k=0;k<textures.length;k++){const {target,o}=textures[k];gl.activeTexture(gl.TEXTURE0+k);gl.bindTexture(target,o);}
        gl.uniform2f(uni.size,canvas.width,canvas.height);gl.uniform2f(uni.look,x*depth,y*depth);
        gl.uniform1f(uni.t,t);gl.uniform1f(uni.wind,wind);
        for(let i=0;i<5;i++){const hit=taps[i];rings[i*3]=hit?hit.x:0;rings[i*3+1]=hit?hit.y:0;rings[i*3+2]=hit?hit.age:-1;}
        gl.uniform3fv(uni.tap,rings);gl.drawArrays(gl.TRIANGLES,0,3);
      },
      dispose() {if(closed)return;closed=true;for(const {o} of textures)gl.deleteTexture(o);gl.deleteProgram(program);gl.deleteProgram(seaProgram);gl.deleteFramebuffer(target);}
    };
  }
  scenes.grotto=open;
})();
