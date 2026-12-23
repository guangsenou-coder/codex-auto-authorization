/* 云光 installed appearance — decorative only; no network, accounts or task state. */
(()=>{
 'use strict';
 if(document.getElementById('cloudlight-scene'))return;
 const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(v,b)),lerp=(a,b,f)=>a+(b-a)*f,PI=Math.PI;
 const hex=a=>'#'+a.map(n=>Math.round(clamp(n,0,255)).toString(16).padStart(2,'0')).join('').toUpperCase();
 const fromHex=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)),white=[255,255,255];
 const themes={0:{colors:['#1363F1','#26D8DA','#8062F8','#E99BEE','#FFC591']},6:{colors:['#8897CE','#BEDCFF','#FEC7D7','#E2ADFC','#FFF1D8']}};
 function vivid(c,s=1){let v=c[0]*.3+c[1]*.55+c[2]*.15;return c.map(x=>clamp(v+(x-v)*s,0,255))}
// Aurora × Cirrus. Analytic layered surfaces and an independent native-pixel edge pass.
// The field and the highlights share the exact same moving surface; nothing is a video.
const vaporBuffers=new WeakMap();
const hueMix=(left,right,x)=>left.map((n,i)=>lerp(n,right[i],x));
function bridge(p){return p<=0?0:p>=1?1:p*p*(3-2*p)}
function pulse(a,b,c){const m=(a-b)/c;return 1/(1+m*m)}
function fluidInk(p){
 // Respect the original colour stops, but pair violet with lilac and blush with rose.
 const paired=[0,1,3,2,4];
 return themes[0].colors.map((h,i)=>hex(hueMix(fromHex(h),fromHex(themes[6].colors[paired[i]]),p)))
}
function flowPaint(ctx,palette,t,hero,tilt={},dew=.42,hires=false,gpu=null,surfaceDensity=0){
 const W=ctx.canvas.width,H=ctx.canvas.height;
 const small=W/H<1.35;
 if(W<1||H<1)return;
 const S=hires||gpu?1:Math.min(1,Math.sqrt((hero?108000:76000)/(W*H)));
 // Only the surface control curves are interpolated. All light, shadows, refractions
 // and coverage are evaluated at full physical resolution in the fragment shader.
 const w=gpu?.linear?Math.min(512,Math.max(280,Math.ceil(W/5))):Math.round(W*S),h=Math.round(H*S);
 const column=gpu?gpu.columnData(w):null;
 let surface=gpu?null:vaporBuffers.get(ctx);
 if(!gpu&&(!surface||surface.width!==w||surface.height!==h||surface.hires!==hires)){
  let buffer=hires?ctx.canvas:document.createElement('canvas');if(!hires){buffer.width=w;buffer.height=h}
  let g=hires?ctx:buffer.getContext('2d',{alpha:false});const pix=g.createImageData(w,h);
  surface={width:w,height:h,buffer,g,pix,hires,arcs:Array.from({length:3},()=>new Float32Array(w+1))};
  vaporBuffers.set(ctx,surface)
 }
 const {buffer,g,pix,arcs}=surface||{},bytes=pix?.data;
 const [azure,mint,iris,petal,apricot]=palette.map(c=>vivid(c,1.205+.105*dew));
 const anchor=1-dew*.5;
 const jewel=(color,lightness)=>color.map(x=>clamp(x*(1-lightness*anchor),0,255));
 const pale=(c,f)=>hueMix(c,white,f);
 const calm=dew, body=1-.25*calm;
 const sin=Math.sin,cos=Math.cos;
 // Independent periods, translating shoulders and delayed secondary inflections.
 const s=t+.34*sin(.37*t+.7)+.17*sin(.86*t-1.1);
 const a=.59*sin(.755*s-.47)+.31*cos(.479*t+1.25)+.1*sin(1.62*t+.9);
 const b=.52*sin(.594*s+1.75)+.34*sin(.973*t-.7)+.14*cos(1.144*t);
 const c=.56*cos(.513*t+.98)+.30*sin(1.164*s+.4)+.14*sin(.761*t-1.3);
 const mx=tilt.x||0,my=tilt.y||0,dp=tilt.water,tx=tilt.px??.5,ty=tilt.py??.48,heat=tilt.glow||0;
 const left=.133+.104*a+.051*mx,right=.86+.106*c-.029*mx,near=.56+.134*b+.067*mx;
 const h0=.218+.10*b+.066*my,h1=.206+.102*c-.052*my,h2=.535+.087*a+.052*my;
 const widthA=.444+.045*c,widthB=.452+.044*a,widthC=.52+.091*sin(.423*t+.2);
 const midA=.303+.22*sin(s*.57+1.23),midB=.73+.19*cos(t*.745+.36),flick=.28+.39*sin(s*.78-.82);
 const lightA=.25+.4*sin(.68*s-.3),lightB=.72+.37*sin(.53*t+.72),lightC=.5+.41*cos(.835*s-.32);
 const skyLeft=pale(hueMix(azure,mint,.44),.02+calm*.225),skyCenter=pale(hueMix(iris,petal,.51),.10+.13*calm);
 const skyRight=pale(hueMix(petal,apricot,.69),.06+calm*.09);
 // On thumbnails, paused stills and 4K exports, shade the actual signed distance.
 // This is independent of CSS scaling: coverage is relative to the output pixel.
 const density=surfaceDensity||Math.max(.82,H/645),edgeAA=.56/density;
 const shade=new Float64Array(3);
 function contour(distance,highlight,glass,R,G,B){
  if(distance < -28 || distance > 38){shade[0]=R;shade[1]=G;shade[2]=B;return}
  const light=Math.min(1,highlight);
  const hem=.06*(1-bridge((Math.abs(distance+.12)-(.49-edgeAA))/(.126+2*edgeAA)));
  const groove=pulse(distance,1.32,2.4)*(.11+.065*light)+pulse(distance,-1.33,3.8)*(.035+.045*light);
  const charge=pulse(distance,3.18+.94*light,3.9)*(.06+.063*light);
  const echo=pulse(distance,17-12*light,1.58+3*(1-light))*light*.06;
  const g=groove,s=charge+echo;
  const gloss=clamp((pulse(distance,-.14,8.6)*(.052+.095*light)+hem*(.65+.35*light)));
  shade[0]=lerp(lerp(lerp(R,glass[0]*.5+23,g),glass[0]*.2+204,s),255,gloss);
  shade[1]=lerp(lerp(lerp(G,glass[1]*.5+31,g),glass[1]*.2+204,s),255,gloss);
  shade[2]=lerp(lerp(lerp(B,glass[2]*.5+78.5,g),glass[2]*.2+204,s),255,gloss);
 }
 const stamp=(at,col,x)=>{column[at]=col[0];column[at+1]=col[1];column[at+2]=col[2];column[at+3]=x};
 for(let i=0;i<=w;i++){
  if(gpu&&i===w)break;
  const x=gpu?i/Math.max(1,w-1):(hires?(i+.5)/w:i/w);
  const z=dp?x*(dp[0].length-1):0,ind=Math.floor(z),fract=z-ind;
  const lift=l=>{
   if(!dp)return 0;
   const v=dp[l],a0=v[Math.max(0,ind-1)],a1=v[ind],a2=v[Math.min(v.length-1,ind+1)],a3=v[Math.min(v.length-1,ind+2)];
   return a1+.5*fract*(a2-a0+fract*((2*a0-5*a1+4*a2-a3)+fract*(-a0+3*a1-3*a2+a3)))
  };
  const u=(x-left)/widthA,v=(x-right)/widthB,r=(x-near)/widthC;
  const foldA=.058*sin(5.9*x-.92*s+.57)+.028*cos(11*x+.63*t)+.019*sin(13.6*x-1.28*t+1.79);
  const foldB=.067*cos(6.75*x+.83*t-.45)+.025*sin(12.3*x-.78*s+.3)+.014*cos(16.9*x+1.08*t);
  const foldC=.064*sin(7.58*x-.77*s+2.15)+.032*sin(10.2*x+.62*t+1.15)+.019*cos(15.3*x-.9*t);
  const l0=h0+(.565+.085*a)*u*u+foldA+lift(0);
  const l1=h1+(.549+.092*b)*v*v+foldB+lift(1);
  const l2=h2+.495*r*r+foldC+lift(2);
  if(!gpu){arcs[0][i]=l0;arcs[1][i]=l1;arcs[2][i]=l2}
  if(i===w)continue;
  const da=pulse(x,lightA,.115),db=pulse(x,lightB,.145),dc=pulse(x,lightC,.103);
  const space=bridge((x-.03)/.61),afternoon=bridge((x-.41-c*.1)/.565);
  const zenith=hueMix(hueMix(skyLeft,skyCenter,space),skyRight,afternoon);
  const halo=pulse(x,.48+.205*a,.26);
  const gl=heat*pulse(x,tx,small?.172:.105);
  const ai=.25+.685*pulse(x,midA,.17),bi=.15+.77*pulse(x,midB,.22);
  const a0=pale(hueMix(mint,azure,.04+.22*da),.37+.20*calm),a1=hueMix(mint,azure,.016+.08*ai);
  const a2=jewel(hueMix(azure,iris,.035+.54*bridge((x-.11+b*.1)/.56)),.075+.13*ai);
  const a3=hueMix(azure,mint,.32+.6*pulse(x,.04+.12*b,.16));
  const b0=pale(hueMix(apricot,petal,.23+.51*bi),.285+.28*calm);
  const b1=hueMix(petal,apricot,.17+.66*pulse(x,.93+.12*a,.15));
  const b2=jewel(hueMix(iris,petal,.045+.37*pulse(x,midB,.16)),.08+.143*pulse(x,midB,.19)),b3=hueMix(iris,apricot,.13+.78*pulse(x,.99+.06*a,.215));
  const c0=pale(hueMix(iris,petal,bridge((x-.23)/.51)),.35+.39*calm);
  const c1=hueMix(azure,iris,.1+.64*bridge((x-.14)/.47));
  const c2=jewel(hueMix(c1,apricot,bridge((x-.47-.12*c)/.49)),.095+.19*pulse(x,.41+.34*flick,.242));
  const c3=pale(hueMix(azure,petal,.09+.80*bridge((x-.24)/.55)),.025+.16*calm);
  const open=bridge((x-.11)/.67),cloud=pulse(x,flick+.36,.185);
  const hazeA=.145+.045*ai+.033*b,hazeB=.145+.045*bi+.024*a;
  const litA=(.12+.48*da)*body,litB=(.13+.44*db)*body,litC=.3+.46*dc;
  const hot=.183+.04*cos(8*x+s*.77)+.03*calm;
  const crown=hero?pulse(x,.495+.047*a,small?.353:.213):0;
  if(gpu){
   let off=i*4;const step=w*4;
   column[off]=l0;column[off+1]=l1;column[off+2]=l2;column[off+3]=gl;
   stamp(off+=step,zenith,halo);stamp(off+=step,a0,ai);stamp(off+=step,a1,hazeA);
   stamp(off+=step,a2,litA);stamp(off+=step,a3,a);stamp(off+=step,b0,bi);stamp(off+=step,b1,hazeB);
   stamp(off+=step,b2,litB);stamp(off+=step,b3,c);stamp(off+=step,c0,cloud);stamp(off+=step,c2,hot);stamp(off+=step,c3,litC);
   off+=step;column[off]=open;column[off+1]=crown;column[off+2]=da;column[off+3]=db;column[off+step]=dc;
   continue
  }
  const nrm=l=>h/(density*Math.hypot(1,(arcs[l][i]-arcs[l][Math.max(0,i-1)])*h));
  const na=hires?nrm(0):1,nb=hires?nrm(1):1,nc=hires?nrm(2):1;
  let offset=i*4;
  for(let j=0;j<h;j++,offset+=w*4){
   const y=(j+.5)/h,p=y-l0,q=y-l1,rh=y-l2;
   const co=bridge((y+.03)*1.5),brume=clamp(.012+.04*halo+.33*pulse(y,.35,.265)*halo+.06*dew);
   let R=lerp(zenith[0],iris[0],co*.67),G=lerp(zenith[1],iris[1],co*.67),B=lerp(zenith[2],iris[2],co*.67);
   R+=brume*(255-R);G+=brume*(255-G);B+=brume*(255-B);
   if(p>-.045){
    const cover=(hires?bridge((p*na+3.2)/6.6):bridge((p+.0037)/.0074))*.985, depth=bridge((p-.035)/(.296+.054*a)),lower=bridge((p-.326)/.288);
    const edge=pulse(p,0,.056+.043*dew),frost=litA*pulse(p,.012,.021)*.55+.125*pulse(p,hazeA,.102)*ai;
    const fR=lerp(lerp(a1[0],a2[0],depth),a3[0],lower),fG=lerp(lerp(a1[1],a2[1],depth),a3[1],lower),fB=lerp(lerp(a1[2],a2[2],depth),a3[2],lower);
    R=lerp(R,lerp(lerp(fR,a0[0],edge),255,frost),cover);
    G=lerp(G,lerp(lerp(fG,a0[1],edge),255,frost),cover);
    B=lerp(B,lerp(lerp(fB,a0[2],edge),255,frost),cover);
   }
   if(hires&&Math.abs(p)<.13){contour(p*na,da+gl*.32,a1,R,G,B);R=shade[0];G=shade[1];B=shade[2]}
   if(q>-.045){
    const cover=(hires?bridge((q*nb+3.2)/6.6):bridge((q+.0037)/.0074))*(.80+.18*open),depth=bridge((q-.032)/(.335+.032*c)),lower=bridge((q-.284)/.45);
    const edge=pulse(q,.001,.056+.04*dew),frost=litB*pulse(q,.012,.023)*.5+.118*pulse(q,hazeB,.092)*bi;
    const fR=lerp(lerp(b1[0],b2[0],depth),b3[0],lower),fG=lerp(lerp(b1[1],b2[1],depth),b3[1],lower),fB=lerp(lerp(b1[2],b2[2],depth),b3[2],lower);
    R=lerp(R,lerp(lerp(fR,b0[0],edge),255,frost),cover);
    G=lerp(G,lerp(lerp(fG,b0[1],edge),255,frost),cover);
    B=lerp(B,lerp(lerp(fB,b0[2],edge),255,frost),cover)
   }
   if(hires&&Math.abs(q)<.13){contour(q*nb,db+gl*.32,b1,R,G,B);R=shade[0];G=shade[1];B=shade[2]}
   if(rh>-.047){
    const cover=(hires?bridge((rh*nc+3.8)/7.9):bridge((rh+.0042)/.0084))*(.57+.205*bridge(rh/.22)+.081*cloud),f=bridge((rh-.14)/hot),edge=pulse(rh,.001,.061+.049*dew);
    const frost=litC*pulse(rh,.013,.019)*.38+.142*pulse(rh,.115,.09)*cloud;
    R=lerp(R,lerp(lerp(lerp(c2[0],c3[0],f),c0[0],edge),255,frost),cover);
    G=lerp(G,lerp(lerp(lerp(c2[1],c3[1],f),c0[1],edge),255,frost),cover);
    B=lerp(B,lerp(lerp(lerp(c2[2],c3[2],f),c0[2],edge),255,frost),cover);
   }
   if(hires&&Math.abs(rh)<.13){contour(rh*nc,dc+gl*.34,c0,R,G,B);R=shade[0];G=shade[1];B=shade[2]}
   let shine=.014+.08*dew+.111*cloud*pulse(y,.58+.17*a,.145)+.24*gl*pulse(y,ty,.15);
   const bend=1+.224*(1-calm)*pulse(y,.56,.34),avg=.24*R+.62*G+.14*B;
   R=avg+(R-avg)*bend;G=avg+(G-avg)*bend;B=avg+(B-avg)*bend;
   if(hero){
    const protect=crown*pulse(y,.31,.21)*.56;
    shine=1-(1-shine)*(1-protect)*(1-.785*(1-bridge((y+.042)/.39)))*(1-bridge((y-.645)/.333));
   }
   let grain=0;
   if(hires){const a=.06711056*i+.00583715*j,k=52.982*(a-Math.floor(a));grain=(k-Math.floor(k)-.5)*.895}
   bytes[offset]=lerp(R,255,shine)+grain;bytes[offset+1]=lerp(G,255,shine)+grain;bytes[offset+2]=lerp(B,255,shine)+grain;bytes[offset+3]=255
  }
 }
 if(gpu){gpu.draw(h,iris,dew,ty);return}
 if(hires){ctx.putImageData(pix,0,0);return}
 g.putImageData(pix,0,0);
 ctx.save();ctx.resetTransform();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';ctx.drawImage(buffer,0,0,W,H);
 // Sub-pixel polished hems. A travelling hot spot separates light passing through from reflection.
 const ratio=clamp(H/400,.85,5.4);
 for(let layer=0;layer<3;layer++){
  const line=arcs[layer],lx=[lightA,lightB,lightC][layer];
  ctx.save();ctx.beginPath();let any=false,previous=false;
  const inc=1;
  for(let p=0;p<=w;p+=inc){
   const y=line[p],x=p/w;
   if(y>1.09||y<-.09){previous=false;continue}
   if(previous)ctx.lineTo(x*W,y*H);else ctx.moveTo(x*W,y*H);
   any=previous=true
  }
  if(!any){ctx.restore();continue}
  const grad=ctx.createLinearGradient(0,0,W,0),underside=ctx.createLinearGradient(0,0,W,0);
  for(let k=0;k<=64;k++){
   const u=k/64,idx=Math.min(w,Math.floor(w*u)),y=line[idx];
   const down=layer===0?Math.min(arcs[1][idx],arcs[2][idx]):layer===1?arcs[2][idx]:1.5;
   const occlusion=1-.79*bridge((y-down+.022)/.062);
   const glint=pulse(u,lx,.096)*.48+pulse(u,.68-.34*cos(.74*t+layer),.22)*.15;
   const alpha=clamp((.032+glint*.04+.19*heat*pulse(u,tx,.11))*occlusion*(hero?(1-bridge((y-.65)/.28)):1));
   grad.addColorStop(u,'rgba(255,255,255,'+alpha.toFixed(3)+')');
   underside.addColorStop(u,'rgba(70,78,170,'+alpha.toFixed(3)+')')
  }
  ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle=grad;ctx.globalAlpha=.18;
  ctx.lineWidth=4.6*ratio;ctx.stroke();
  ctx.save();ctx.translate(0,1.24*ratio);ctx.globalCompositeOperation='multiply';
  ctx.globalAlpha=.115;ctx.strokeStyle=underside;ctx.lineWidth=1.38*ratio;ctx.stroke();ctx.restore();
  ctx.save();ctx.translate(0,-1.29*ratio);ctx.globalCompositeOperation='multiply';ctx.strokeStyle=underside;ctx.globalAlpha=.065;ctx.lineWidth=1.7*ratio;ctx.stroke();ctx.restore();
  ctx.globalAlpha=.12;ctx.lineWidth=3.2*ratio;ctx.stroke();
  ctx.save();ctx.translate(0,3.24*ratio);ctx.globalAlpha=.08;ctx.lineWidth=3.1*ratio;ctx.stroke();ctx.restore();
  ctx.restore()
 }
 ctx.restore()
}
// A native-density fragment pass. The column texture holds the parametric
// surfaces and their inks, never a raster thumbnail of the final image.
function createSilkGPU(canvas){
 let gl;
 try{
  gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,powerPreference:'low-power',depth:false,stencil:false});
  if(!gl)return null;
  const shader=(type,src)=>{
   const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
   if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
   return s
  };
  const vs=shader(gl.VERTEX_SHADER,`#version 300 es
void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(p*2.0-1.0,0.0,1.0);
}`);
  const fs=shader(gl.FRAGMENT_SHADER,`#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D curve;
uniform vec4 sheet;
uniform vec3 uIris;
uniform vec2 spanAndBias;
out vec4 pixel;
const vec3 snow=vec3(255.);
vec4 col(int n){return texture(curve,vec2(gl_FragCoord.x*spanAndBias.x+spanAndBias.y,(float(n)+.5)/15.));}
float bell(float y,float mid,float s){float d=(y-mid)/s;return 1./(1.+d*d);}
vec3 polish(vec3 rgb,float px,float flash,vec3 glass,float entered){
 // A hairline in device space, a shaded undercut, a soft reflected second edge.
 float aa=.575/sheet.y;
 float rim=.07*(1.-smoothstep(.53-aa,.685+aa,abs(px+.12)));
 float groove=bell(px,1.43,2.4)*(.12+.065*flash);
 float light=bell(px,3.15+.94*flash,3.9)*(.06+.063*flash);
 float glow=bell(px,-.14,8.6)*(.052+.095*flash);
 float indent=bell(px,-1.46,3.8)*(.035+.045*flash);
 vec3 underside=mix(glass,vec3(46.,62.,157.),.5);
 rgb=mix(rgb,underside,indent+groove);
 rgb=mix(rgb,mix(glass,snow,.83),light);
 // A curved caustic narrows as its focus passes the viewer.
 float focus=bell(px,15.-flash*10.,1.52+3.*(1.-min(1.,flash)));
 rgb=mix(rgb,mix(glass,snow,.68),focus*flash*.06);
 return mix(rgb,snow,clamp((glow+rim*(.63+.365*flash))*entered,0.,1.));
}
void main(){
 vec4 ls=col(0),sky=col(1),a0=col(2),a1=col(3),a2=col(4),a3=col(5),b0=col(6),b1=col(7),b2=col(8),b3=col(9),c0=col(10),c2=col(11),c3=col(12),uv=col(13),glints=col(14);
 float y=1.-gl_FragCoord.y/sheet.x,dew=sheet.z,lum=sky.w,a=a3.w,c=b3.w,cloud=c0.w;
 vec3 d=vec3(y)-ls.xyz;
 vec3 dx=dFdx(d),dy=dFdy(d);
 vec3 dist=d/max(vec3(.0000001),sqrt(dx*dx+dy*dy))/sheet.y;
 float p=d.x,q=d.y,r=d.z;
 float co=smoothstep(0.,1.,(y+.03)*1.5),brume=.012+.04*lum+.33*bell(y,.35,.265)*lum+.06*dew;
 vec3 rgb=mix(mix(sky.xyz,uIris,co*.67),snow,brume);
 if(dist.x > -32.){
  float frost=a2.w*bell(p,.012,.021)*.55+.125*bell(p,a1.w,.102)*a0.w;
  vec3 face=mix(mix(a1.xyz,a2.xyz,smoothstep(.035,.331+.054*a,p)),a3.xyz,smoothstep(.326,.614,p));
  face=mix(mix(face,a0.xyz,bell(p,0.,.056+.043*dew)),snow,frost);
  rgb=mix(rgb,face,.985*smoothstep(-3.2,3.4,dist.x));
  rgb=polish(rgb,dist.x,uv.z+ls.w*.32,a1.xyz,1.);
 }
 if(dist.y > -32.){
  float frost=b2.w*bell(q,.012,.023)*.50+.118*bell(q,b1.w,.092)*b0.w;
  vec3 face=mix(mix(b1.xyz,b2.xyz,smoothstep(.032,.367+.032*c,q)),b3.xyz,smoothstep(.284,.734,q));
  face=mix(mix(face,b0.xyz,bell(q,.001,.056+.04*dew)),snow,frost);
  rgb=mix(rgb,face,(.80+.18*uv.x)*smoothstep(-3.2,3.4,dist.y));
  rgb=polish(rgb,dist.y,uv.w+ls.w*.32,b1.xyz,1.);
 }
 if(dist.z > -32.){
  float frost=c3.w*bell(r,.013,.019)*.38+.142*bell(r,.115,.09)*cloud;
  vec3 face=mix(mix(mix(c2.xyz,c3.xyz,smoothstep(.14,.14+c2.w,r)),c0.xyz,bell(r,.001,.061+.049*dew)),snow,frost);
  float cover=(.57+.205*smoothstep(0.,.22,r)+.081*cloud)*smoothstep(-3.8,4.1,dist.z);
  rgb=mix(rgb,face,cover);
  rgb=polish(rgb,dist.z,glints.x+ls.w*.34,c0.xyz,1.);
 }
 float shine=.014+.08*dew+.111*cloud*bell(y,.58+.17*a,.145)+.24*ls.w*bell(y,sheet.w,.15);
 float bend=1.+.224*(1.-dew)*bell(y,.56,.34),avg=dot(rgb,vec3(.24,.62,.14));
 rgb=vec3(avg)+(rgb-avg)*bend;
 float protect=uv.y*bell(y,.31,.21)*.56;
 shine=1.-(1.-shine)*(1.-protect)*(1.-.785*(1.-smoothstep(-.042,.348,y)))*(1.-smoothstep(.645,.978,y));
 // Sub-LSB, temporally stable gradient dithering. The type is ordinary DOM, not raster text.
 float grain=fract(52.982*(fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))-.5;
 pixel=vec4(clamp((mix(rgb,snow,shine)+grain*.93)/255.,0.,1.),1.);
}`);
  const pr=gl.createProgram();gl.attachShader(pr,vs);gl.attachShader(pr,fs);gl.linkProgram(pr);
  if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));
  gl.deleteShader(vs);gl.deleteShader(fs);gl.useProgram(pr);
  const param=gl.getUniformLocation(pr,'sheet'),uIris=gl.getUniformLocation(pr,'uIris');
  const tex=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
  const linear=!!gl.getExtension('OES_texture_float_linear'),kernel=linear?gl.LINEAR:gl.NEAREST;
  const span=gl.getUniformLocation(pr,'spanAndBias');
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,kernel);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,kernel);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(pr,'curve'),0);gl.disable(gl.BLEND);gl.disable(gl.DITHER);
  const rows=15,limit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
  let columns=null,wide=0;
  const renderer={ok:true,canvas,density:1,limit,linear,
   columnData(w){
    if(w!==wide){
     wide=w;columns=new Float32Array(w*4*rows);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,w,rows,0,gl.RGBA,gl.FLOAT,null)
    }
    return columns
   },
   draw(h,iris,dew,ty){
    gl.viewport(0,0,canvas.width,h);gl.uniform2f(span,(wide-1)/(wide*canvas.width),.5/wide);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,wide,rows,gl.RGBA,gl.FLOAT,columns);
    gl.uniform4f(param,h,renderer.density,dew,ty);gl.uniform3f(uIris,iris[0],iris[1],iris[2]);
    gl.drawArrays(gl.TRIANGLES,0,3)
   }
  };
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();renderer.ok=false;render()});
  return renderer
 }catch(err){console.warn('使用本地画布绘制：',err.message);return null}
}
// A damped flexible surface for each depth plane. Pointer impulses travel along the
// surface, and retain momentum after the pointer stops. Integrate in small fixed steps.
function wakeField(){
 const n=65,arr=()=>new Float32Array(n),w=[arr(),arr(),arr()],v=[arr(),arr(),arr()];
 const P={x:.51,y:.48,g:0,vy:0,vx:0,last:-1000,dn:false}, state={water:w,px:.5,py:.5,glow:0,kick:0};
 function feed(x,y,now,press=false){
  x=clamp(x);y=clamp(y);
  const delay=now-P.last,gap=delay>145,dt=Math.max(14,delay);
  let dx=gap?0:clamp((x-P.x)/dt*22,-.17,.17),dy=gap?0:clamp((y-P.y)/dt*22,-.16,.16);
  P.x=x;P.y=y;P.last=now;
  P.vy=lerp(P.vy,dy,.56);P.vx=lerp(P.vx,dx,.56);
  P.g=clamp(P.g+(press?.93:.086)+Math.hypot(dx,dy)*2.4);
  if(press){
   P.dn=true;for(let l=0;l<3;l++)for(let i=0;i<n;i++){
    const offset=(i/(n-1)-x)/(.077+.021*l),weight=Math.exp(-offset*offset);
    v[l][i]+=(l===1?-.53:l===0?.48:.88)*weight
   }
  }
 }
 function step(elapsed){
  const steps=Math.max(1,Math.ceil(elapsed/8.333)),dt=Math.min(.009,elapsed*.001/steps);
  for(let p=0;p<steps;p++){
   P.g*=Math.exp(-dt*2.7);P.vx*=Math.exp(-dt*5.7);P.vy*=Math.exp(-dt*5.2);
   const magnetic=P.dn?.93:P.g;
   state.glow=lerp(state.glow,magnetic,1-Math.exp(-dt*12));
   state.px=lerp(state.px,P.x,1-Math.exp(-dt*17));state.py=lerp(state.py,P.y,1-Math.exp(-dt*15));
   for(let l=0;l<3;l++){
    const a=w[l],s=v[l],stiff=[61,48,96][l],resist=[8,7.3,9.4][l],carry=[420,310,570][l],radius=[.112,.14,.095][l];
    const mag=[.77,.92,1.14][l],wake=state.glow*mag;
    for(let i=0;i<n;i++){
     const d=(i/(n-1)-state.px)/radius,shape=Math.exp(-d*d*.78);
     const goal=shape*wake*clamp((state.py-[.31,.26,.51][l])*.23+P.vy*.58+(P.dn?.062:-.024)-d*(P.vx*.94+.014),-.14,.15);
     const lap=(a[i>0?i-1:0]+a[i<n-1?i+1:i]-2*a[i])*carry;
     s[i]+=(stiff*(goal-a[i])+lap-resist*s[i])*dt;
    }
    for(let i=0;i<n;i++)a[i]=clamp(a[i]+s[i]*dt,-.166,.17);
   }
  }
  return state
 }
 function release(){P.dn=false}
 return {feed,step,release,state}
}

 const scene=document.createElement('div');scene.id='cloudlight-scene';scene.setAttribute('aria-hidden','true');
 const gpuCanvas=document.createElement('canvas'),cpuCanvas=document.createElement('canvas');
 gpuCanvas.className='cloudlight-canvas';cpuCanvas.className='cloudlight-canvas';
 scene.append(gpuCanvas,cpuCanvas);document.body.prepend(scene);
 document.body.classList.add('cloudlight-skin');
 const reduce=matchMedia('(prefers-reduced-motion: reduce)'),gpu=createSilkGPU(gpuCanvas),cpu=cpuCanvas.getContext('2d',{alpha:false});
 const simulation=wakeField(),inks=fluidInk(.42).map(fromHex);
 const tilt={...simulation.state,x:0,y:0},aim={x:0,y:0};
 let time=.81,last=0,raf=0,visible=true,resizing=0;
 function render(){
  if(gpu?.ok){cpuCanvas.style.visibility='hidden';flowPaint(gpu,inks,time,true,tilt,.42,false,gpu)}
  else{cpuCanvas.style.visibility='visible';flowPaint(cpu,inks,time,true,tilt,.42,reduce.matches)}
 }
 function wakeUp(){if(!raf&&visible&&!document.hidden&&!reduce.matches)raf=requestAnimationFrame(frame)}
 function frame(now){
  raf=0;if(document.hidden||!visible){last=0;return}
  const dt=last?Math.min(50,now-last):16;
  if(last&&dt<12){wakeUp();return}last=now;
  time+=dt*.00032;Object.assign(tilt,simulation.step(dt));
  const ease=1-Math.exp(-dt/420);tilt.x=lerp(tilt.x,aim.x,ease);tilt.y=lerp(tilt.y,aim.y,ease);
  render();wakeUp()
 }
 function size(){
  const b=scene.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2.5,Math.min(gpu?.limit||4096,4096)/b.width);
  const w=Math.max(1,Math.round(b.width*d)),h=Math.max(1,Math.round(b.height*d));
  for(const c of [gpuCanvas,cpuCanvas]){if(c.width!==w)c.width=w;if(c.height!==h)c.height=h}
  if(gpu)gpu.density=d;render();wakeUp();placeMarker(true)
 }
 function pointer(ev,down=false){
  if(reduce.matches||document.hidden||!visible||!ev.isPrimary)return;
  const b=scene.getBoundingClientRect();if(ev.clientY<0||ev.clientY>b.bottom||ev.target.closest('dialog'))return;
  const x=clamp((ev.clientX-b.x)/b.width),y=clamp((ev.clientY-b.y)/b.height);
  simulation.feed(x,y,performance.now(),down);aim.x=(x-.5)*.28;aim.y=(y-.5)*.22
 }
 window.addEventListener('pointermove',e=>pointer(e),{passive:true});
 window.addEventListener('pointerdown',e=>{if(!e.target.closest('button,input,select,textarea,summary,a'))pointer(e,true)},{passive:true});
 for(const name of ['pointerup','pointercancel','blur'])window.addEventListener(name,()=>{simulation.release();aim.x=aim.y=0},{passive:true});
 document.documentElement.addEventListener('pointerleave',()=>{simulation.release();aim.x=aim.y=0});
 document.addEventListener('visibilitychange',()=>{last=0;if(document.hidden)simulation.release();else wakeUp()});
 new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;last=0;wakeUp()}).observe(scene);
 reduce.addEventListener('change',()=>{last=0;if(reduce.matches&&raf){cancelAnimationFrame(raf);raf=0}render();wakeUp()});
 window.addEventListener('resize',()=>{cancelAnimationFrame(resizing);resizing=requestAnimationFrame(size)},{passive:true});
 const tabBar=document.getElementById('filter-tabs');
 function placeMarker(instant=false){
  if(!tabBar)return;const button=tabBar.querySelector('button.active');if(!button)return;
  const b=button.getBoundingClientRect(),parent=tabBar.getBoundingClientRect();
  tabBar.style.setProperty('--glass-x',(b.left-parent.left+tabBar.scrollLeft)+'px');
  tabBar.style.setProperty('--glass-w',b.width+'px');
  tabBar.style.setProperty('--glass-h',b.height+'px');
  tabBar.style.setProperty('--glass-y',(b.top-parent.top)+'px');

 }
 if(tabBar){
  tabBar.classList.add('cloudlight-marker');
  new MutationObserver(()=>placeMarker()).observe(tabBar,{subtree:true,attributes:true,attributeFilter:['class','aria-pressed']});
  new ResizeObserver(()=>placeMarker(true)).observe(tabBar);
 }
 size();document.fonts.ready.then(size);
})();