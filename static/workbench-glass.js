/* Local decorative optics. No network, content cloning, credentials, or task APIs.
 * Design research: React Bits GlassSurface (layer separation), rdev/liquid-glass-react
 * (SVG channel displacement), Motion (damped motion). Independently implemented for
 * the existing vanilla DOM; references and license information in UI-REFERENCES.md.
 */
(()=>{'use strict';
 if(document.getElementById('b-liquid-defs')||!document.body.classList.contains('b-workbench'))return;
 const ns='http://www.w3.org/2000/svg',make=(tag,attrs={})=>{const el=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el};
 const svg=make('svg',{'id':'b-liquid-defs','class':'lg-svg-defs','aria-hidden':'true','focusable':'false'}),defs=make('defs');svg.append(defs);document.body.append(svg);
 const reduced=matchMedia('(prefers-reduced-motion:reduce)');
 const svgOK=CSS.supports('backdrop-filter','url("#b-liquid-defs")')&&/Chrome|Chromium|Edg\//.test(navigator.userAgent);
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),smooth=x=>x*x*(3-2*x);
 const targets=[['export-card',true,16],['b-commandbar',true,12],['accounts-section',false,0]],surfaces=[];
 let raf=0,last=0,phase=0;
 function mapFor(w,h,r,rim){
  const down=Math.min(1,1400/w,420/h),W=Math.max(2,Math.ceil(w*down)),H=Math.max(2,Math.ceil(h*down));
  const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d'),im=g.createImageData(W,H),b=im.data;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const px=(x+.5)/down-w/2,py=(y+.5)/down-h/2,qx=Math.abs(px)-w/2+r,qy=Math.abs(py)-h/2+r;
   const ox=Math.max(qx,0),oy=Math.max(qy,0),len=Math.hypot(ox,oy),dist=len+Math.min(Math.max(qx,qy),0)-r;
   let nx=0,ny=0;
   if(len>.001){nx=ox/len*Math.sign(px);ny=oy/len*Math.sign(py)}else if(qx>qy)nx=Math.sign(px);else ny=Math.sign(py);
   const u=clamp(-dist/rim,0,1),bend=dist<0?1-smooth(u):0,i=(y*W+x)*4;
   b[i]=Math.round(128+nx*bend*122);b[i+1]=Math.round(128+ny*bend*122);b[i+2]=128;b[i+3]=255;
  }
  g.putImageData(im,0,0);return c.toDataURL('image/png');
 }
 function install(id,optics,rim,index){
  const host=document.getElementById(id);if(!host)return;
  host.classList.add('lg-surface');const s={host,optics,rim,index,visible:true,w:0,h:0,r:0,x:.4,y:.1,ax:.4,ay:.1,vx:0,vy:0,heat:0,targetHeat:0,disps:[],filter:null,map:null};
  if(optics){
   const layer=document.createElement('div');layer.className='lg-optic';layer.setAttribute('aria-hidden','true');host.prepend(layer);
   if(svgOK){
    const fid='b-lg-filter-'+index,f=make('filter',{id:fid,x:'-10%',y:'-15%',width:'120%',height:'130%','color-interpolation-filters':'sRGB'});
    const image=make('feImage',{x:'0',y:'0',width:'100%',height:'100%',preserveAspectRatio:'none',result:'map'});f.append(image);
    for(let channel=0;channel<3;channel++){
     const d=make('feDisplacementMap',{in:'SourceGraphic',in2:'map',scale:String(19+channel*.65),xChannelSelector:'R',yChannelSelector:'G',result:'d'+channel});
     const values=Array(20).fill(0);values[channel*6]=1;values[18]=1;
     f.append(d,make('feColorMatrix',{in:'d'+channel,type:'matrix',values:values.join(' '),result:'c'+channel}));s.disps.push(d);
    }
    f.append(make('feBlend',{in:'c0',in2:'c1',mode:'screen',result:'rg'}),make('feBlend',{in:'rg',in2:'c2',mode:'screen'}));
    defs.append(f);s.filter=f;s.map=image;host.style.setProperty('--lg-filter','url("#'+fid+'")');host.dataset.optics='svg-refraction';
   }else host.dataset.optics='frosted-fallback';
  }else host.dataset.optics='edge-light';
  const resize=()=>{
   const box=host.getBoundingClientRect(),radius=parseFloat(getComputedStyle(host).borderTopLeftRadius)||24;
   if(box.width<1||box.height<1)return;
   if(s.w===Math.round(box.width)&&s.h===Math.round(box.height)&&s.r===radius)return;
   s.w=Math.round(box.width);s.h=Math.round(box.height);s.r=radius;
   if(s.map){
    s.filter.setAttribute('filterUnits','userSpaceOnUse');s.filter.setAttribute('x','0');s.filter.setAttribute('y','0');s.filter.setAttribute('width',s.w);s.filter.setAttribute('height',s.h);
    s.map.setAttribute('width',s.w);s.map.setAttribute('height',s.h);s.map.setAttribute('href',mapFor(s.w,s.h,Math.min(radius,s.h/2,s.w/2),rim));
   }
   wake();
  };
  new ResizeObserver(resize).observe(host);resize();
  host.addEventListener('pointermove',e=>{if(reduced.matches)return;const b=host.getBoundingClientRect();s.ax=clamp((e.clientX-b.left)/b.width,0,1);s.ay=clamp((e.clientY-b.top)/b.height,0,1);s.targetHeat=1;wake()},{passive:true});
  host.addEventListener('pointerleave',()=>{s.targetHeat=0;wake()},{passive:true});
  surfaces.push(s);
 }
 function wake(){if(!raf&&!document.hidden&&!reduced.matches&&surfaces.some(s=>s.visible))raf=requestAnimationFrame(frame)}
 function frame(now){
  raf=0;if(document.hidden||reduced.matches)return;
  const elapsed=last?now-last:40;if(elapsed<32){wake();return}last=now;
  const dt=Math.min(elapsed/1000,.05);phase+=dt;
  for(const s of surfaces){
   if(!s.visible)continue;
   if(s.targetHeat===0){s.ax=.5+.34*Math.sin(phase*.31+s.index*1.7);s.ay=.5+.42*Math.cos(phase*.23+s.index)}
   // Time-based critically damped response, not an endlessly repeating sweep.
   s.vx+=(82*(s.ax-s.x)-19*s.vx)*dt;s.vy+=(82*(s.ay-s.y)-19*s.vy)*dt;
   s.x+=s.vx*dt;s.y+=s.vy*dt;s.heat+=(s.targetHeat-s.heat)*(1-Math.exp(-dt*5));
   const angle=125+22*Math.sin(phase*.37+s.index)+Math.atan2(s.y-.5,s.x-.5)*25;
   s.host.style.setProperty('--lg-x',(s.x*100).toFixed(2)+'%');s.host.style.setProperty('--lg-y',(s.y*100).toFixed(2)+'%');
   s.host.style.setProperty('--lg-angle',angle.toFixed(2)+'deg');s.host.style.setProperty('--lg-spark',(.58+s.heat*.27).toFixed(3));
   for(let i=0;i<s.disps.length;i++)s.disps[i].setAttribute('scale',(19+i*.65+Math.sin(phase*.51+s.index)*1.1+s.heat*1.8).toFixed(2));
  }
  wake();
 }
 targets.forEach((a,i)=>install(...a,i));
 const visibility=new IntersectionObserver(entries=>{for(const e of entries){const s=surfaces.find(s=>s.host===e.target);if(s)s.visible=e.isIntersecting}wake()});surfaces.forEach(s=>visibility.observe(s.host));
 document.addEventListener('visibilitychange',()=>{last=0;if(document.hidden&&raf){cancelAnimationFrame(raf);raf=0}else wake()});
 reduced.addEventListener('change',()=>{last=0;if(reduced.matches&&raf){cancelAnimationFrame(raf);raf=0}else wake()});
 wake();
})();
