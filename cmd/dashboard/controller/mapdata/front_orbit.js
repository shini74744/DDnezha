// Decorative front gate. The only inputs are land dots, theme and local randomness.
(() => {
  const body = document.body,
    dark = matchMedia("(prefers-color-scheme: dark)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const canvas = document.getElementById("orbit-earth");
  let setting;
  try {
    setting = localStorage.getItem(body.dataset.themeKey || "vite-ui-theme");
  } catch {}
  const updateTheme = () =>
    body.classList.toggle(
      "night",
      setting === "dark" || (setting !== "light" && dark.matches),
    );
  updateTheme();
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;
  const pi = Math.PI,
    rad = pi / 180,
    cos = Math.cos,
    sin = Math.sin;
  function xyz(lon, lat) {
    const c = cos(lat * rad);
    return [sin(lon * rad) * c, sin(lat * rad), cos(lon * rad) * c];
  }
  const pts = [],
    land = atob(canvas.dataset.land);
  for (let i = 0; i < land.length; i += 2) {
    const lat = land.charCodeAt(i) - 90;
    pts.push(
      xyz(
        ((land.charCodeAt(i + 1) + 0.5) * 360) /
          Math.round(180 * cos(lat * rad)) -
          180,
        lat,
      ),
    );
  }
  // Virtual sites on land, with one or two labels tied to the same marker.
  const names = ["NOVA","LYRA","MIRA","VEGA","ATLAS","ORION","POLAR","RIGEL",
    "ALTA","SIRIUS","AVIA","AURA","LUNA","DENEB","ARCO","IRIS"];
  const dot3 = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const nodes = [];
  for (let n=0; n<1800 && nodes.length<14 && pts.length; n++) {
    const p=pts[Math.floor(Math.random()*pts.length)];
    if (Math.abs(p[1])>.9 || nodes.some(q=>dot3(p,q.p)>.817)) continue;
    const site=names[nodes.length], num=10+Math.floor(Math.random()*88);
    const labels=[site+" "+num];
    if(nodes.length%3===1 || !nodes.length) labels.push(site+" "+(num+1));
    nodes.push({p,labels,alpha:0,slot:-1});
  }

  // Construct an acyclic backbone once. All samples are in globe coordinates,
  // including their height, so the same arc remains attached during rotation.
  const candidates=[], routes=[], region=nodes.map((_,i)=>i);
  for(let i=0;i<nodes.length;i++) for(let j=0;j<i;j++){
    const angle=Math.acos(Math.max(-1, Math.min(1, dot3(nodes[i].p,nodes[j].p))));
    candidates.push({i,j,angle});
  }
  const steps=48;
  for(const {i,j,angle} of candidates.sort((a,b)=>a.angle-b.angle)){
    if(region[i]===region[j] || angle>2.6) continue;
    const merge=region[j];
    for(let k=0;k<region.length;k++) if(region[k]===merge)region[k]=region[i];
    const start=nodes[i].p, end=nodes[j].p;
    const height=Math.min(.135,.09*angle);
    const arc=new Float32Array((steps+1)*3);
    for(let k=0;k<=steps;k++){
      const t=k/steps, a=sin((1-t)*angle), b=sin(t*angle);
      const scale=(1+height*4*t*(1-t))/sin(angle);
      for(let d=0;d<3;d++) arc[3*k+d]=(a*start[d]+b*end[d])*scale;
    }
    routes.push({arc,phase:(routes.length*.61803)%1,period:3600+angle*1900,
      screen:new Float32Array((steps+1)*3)});
  }
  const grid = [];
  for (let lon = -180; lon < 180; lon += 30)
    grid.push(Array.from({ length: 91 }, (_, i) => xyz(lon, i * 2 - 90)));
  for (let lat = -60; lat <= 60; lat += 30)
    grid.push(Array.from({ length: 181 }, (_, i) => xyz(i * 2 - 180, lat)));
  let yaw = -1.69,
    pitch = 0.34,
    r = 0,
    small = false,
    drag = null,
    frame = 0,
    previous = null;
  // Reuse the projected coordinates. A point can be in only one depth band.
  const bands = Array.from({ length: 6 }, () => new Float32Array(pts.length * 2));
  const used = new Uint32Array(bands.length);
  const clamp = (x, l, h) => Math.max(l, Math.min(x, h));
  function draw(now, elapsed) {
    const night = body.classList.contains("night");
    const sy = sin(yaw),
      cy = cos(yaw),
      sx = sin(pitch),
      cx = cos(pitch);
    const project = ([a, b, c]) => {
      const z = c * cy - a * sy;
      return [(a * cy + c * sy) * r, (z * sx - b * cx) * r, z * cx + b * sx];
    };
    const dot = (x, y, d) => {
      ctx.moveTo(x + d, y);
      ctx.arc(x, y, d, 0, 2 * pi);
    };
    const spot = (x, y, d, color) => {
      ctx.beginPath();
      dot(x, y, d);
      ctx.fillStyle = color;
      ctx.fill();
    };
    ctx.clearRect(-2 * r, -2 * r, 4 * r, 4 * r);
    ctx.beginPath();
    for (const line of grid) {
      let visible = false;
      for (const p of line) {
        const depth = p[2] * cy - p[0] * sy;
        const z = depth * cx + p[1] * sx;
        if (z > 0) {
          const x = (p[0] * cy + p[2] * sy) * r;
          const y = (depth * sx - p[1] * cx) * r;
          if (visible) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        visible = z > 0;
      }
    }
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = night ? "#abbad638" : "#57769133";
    ctx.stroke();
    used.fill(0);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const depth = p[2] * cy - p[0] * sy;
      const z = depth * cx + p[1] * sx;
      if (z <= 0.02) continue;
      const band = Math.floor(z * 5.99);
      const data = bands[band], n = used[band];
      data[n] = (p[0] * cy + p[2] * sy) * r;
      data[n + 1] = (depth * sx - p[1] * cx) * r;
      used[band] = n + 2;
    }
    ctx.fillStyle = night ? "#e3f0fa" : "#496983";
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      ctx.globalAlpha = 0.26 + i * 0.12;
      ctx.beginPath();
      const d = r * (0.004 + i * 0.00081);
      for (let j = 0; j < used[i]; j += 2) dot(b[j], b[j + 1], d);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const accent=night?"#99e439":"#4c930c";
    const core=night?"#c2ff61":"#7acd1d";
    const pathColor=night?"#97df36":"#529d19";
    const gain=small?.8:1;
    const smooth = q => { q=clamp(q,0,1);return q*q*(3-2*q) };
    const halo=(x,y,radius,color,strength)=>{
      const g=ctx.createRadialGradient(x,y,0,x,y,radius);
      g.addColorStop(0,color+strength);g.addColorStop(.45,color+"42");
      g.addColorStop(1,color+"00");
      spot(x,y,radius,g);
    };
    ctx.lineJoin="round";ctx.lineCap="round";
    // Do not connect across the hidden hemisphere. The atmosphere remains
    // visible for a short distance above the silhouette.
    for(const {arc,screen,phase,period} of routes){
      let visibility=0, drawing=false;
      ctx.beginPath();
      for(let k=0;k<=steps;k++){
        const n=3*k, a=arc[n],b=arc[n+1],c=arc[n+2];
        const rz=c*cy-a*sy;
        const x=(a*cy+c*sy),y=(rz*sx-b*cx),z=rz*cx+b*sx;
        const visible=z>=0||x*x+y*y>1.0001;
        screen[n]=x*r;screen[n+1]=y*r;screen[n+2]=visible?1:0;
        if(visible) {
          if(drawing)ctx.lineTo(x*r,y*r);
          else ctx.moveTo(x*r,y*r);
          visibility++;
        }
        drawing=visible;
      }
      if(visibility<2)continue;
      const opacity=smooth(visibility/16);
      ctx.globalAlpha=opacity*(night?.48:.56);
      ctx.strokeStyle=pathColor;ctx.lineWidth=gain*1.1;ctx.stroke();
      if(reduced.matches)continue;
      const step=((now/period+phase)%1)*steps;
      const n=3*Math.floor(step),f=step%1;
      if(!screen[n+2]||!screen[n+5])continue;
      const x=screen[n]*(1-f)+screen[n+3]*f,y=screen[n+1]*(1-f)+screen[n+4]*f;
      const from=Math.max(0,n-21);
      ctx.beginPath();
      ctx.moveTo(x,y);
      for(let j=n;j>=from&&screen[j+2];j-=3) ctx.lineTo(screen[j],screen[j+1]);
      const trail=ctx.createLinearGradient(screen[from],screen[from+1],x,y);
      trail.addColorStop(0,accent+"00");
      trail.addColorStop(1,core);
      ctx.globalAlpha=opacity*smooth(step/3)*smooth((steps-step)/3);
      ctx.strokeStyle=trail;ctx.lineWidth=gain*1.7;ctx.stroke();
      halo(x,y,7*gain,accent,"bc");
      spot(x,y,1.85*gain,"#ffffff");
    }

    const marks=nodes.map(node=>({node,p:project(node.p)}));
    const font=clamp(r*.044,10,14), h=Math.round(font+8), gap=4;
    ctx.font="500 "+font+"px system-ui, sans-serif";
    ctx.textBaseline="middle";
    const boxes=[], markers=marks.filter(({p})=>p[2]>.01);
    // Newly visible sites at the horizon must not evict established labels.
    // Keep their current side until there is no room for it.
    const priority = m => (m.node.slot >= 0 ? 2 : 0) + m.p[2];
    markers.sort((a,b)=>priority(b)-priority(a));
    const limit=small?4:10;
    const fade = Math.min(2, elapsed / 50);
    let count=0;
    for(const {node,p:[x,y,z]} of markers){
      const labels=small?node.labels.slice(0,1):node.labels;
      if(node.font!==font){node.w=Math.ceil(ctx.measureText(labels[0]).width)+29;node.font=font}
      const w=node.w;
      const block=labels.length*(h+gap)-gap;
      const elbow=small?13:21;
      const canFit=(a,b)=>a>=-1.18*r&&a+w<=1.18*r&&b>=-1.13*r&&b+block<=1.13*r&&
        !boxes.some(l=>a<l.a+l.w+6&&a+w>l.a-6&&b<l.b+l.block+5&&b+block>l.b-5)&&
        !markers.some(({p:[u,v]})=>u>a-10&&u<a+w+10&&v>b-8&&v<b+block+8);
      const place=s=>{
        const side=s%2===0?-1:1;
        const a=x+side*elbow-(side<0?w:0);
        const b=y-block/2+[0,-1,1][s>>1]*(block*.52+9);
        return {a,b,w,block,side};
      };
      let target=-1;
      if(z>(node.slot<0?.34:.17)&&count+labels.length<=limit){
        const slots=node.slot<0?[0,1,2,3,4,5]:[node.slot];
        for(const s of slots){
          const {a,b}=place(s);
          if(canFit(a,b)){target=s;break}
        }
      }
      if(target>=0)node.slot=target;
      const alpha=target<0?0:smooth((z-.17)/.22);
      node.alpha=reduced.matches?alpha:node.alpha+clamp(alpha-node.alpha,-.19*fade,.15*fade);
      if(node.alpha<=.001||node.slot<0){node.slot=-1;continue}
      const box=place(node.slot);
      if(!canFit(box.a,box.b)&&(drag || node.alpha<.3)){node.slot=-1;node.alpha=0;continue}
      boxes.push({...box,labels,x,y,alpha:node.alpha});
      count+=labels.length;
    }
    for(const {node,p} of marks) if(p[2]<=.01){node.slot=-1;node.alpha=0}
    for(const {a,b,w,side,labels,x,y,alpha} of boxes) {
      const edge=side<0?a+w:a;
      ctx.globalAlpha=alpha*(night?.77:.72);
      ctx.lineWidth=1;ctx.strokeStyle=pathColor;
      for(let j=0;j<labels.length;j++){
        const mid=b+(h+gap)*j+h*.5;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(edge-side*9,mid);
        ctx.lineTo(edge,mid);ctx.stroke();
      }
    }
    for(const {p:[x,y,z]} of markers){
      ctx.globalAlpha=smooth(z/.16);
      const size=small?3:4.1;
      halo(x,y,size*5,accent,"de");
      ctx.strokeStyle=accent+"8c";ctx.lineWidth=.95;
      ctx.beginPath();ctx.arc(x,y,size*2.65,0,2*pi);ctx.stroke();
      spot(x,y,size*1.58,accent+"84");
      spot(x,y,size,core);
      spot(x,y,size*.56,"#fff");
    }
    for(const {a,b,w,labels,alpha} of boxes){
      ctx.globalAlpha=alpha;
      for(let j=0;j<labels.length;j++){
        const top=b+j*(h+gap), mid=top+h*.5;
        ctx.beginPath();
        if(ctx.roundRect)ctx.roundRect(a,top,w,h,6);
        else ctx.rect(a,top,w,h);
        ctx.fillStyle=night?"#080d13eb":"#ffffffef";ctx.fill();
        ctx.strokeStyle=accent+(night?"8c":"85");ctx.lineWidth=1;ctx.stroke();
        halo(a+10,mid,8,accent,"a0");
        spot(a+10,mid,3,night?accent:"#58a20f");
        ctx.fillStyle=night?"#f0f4f8":"#20332b";
        ctx.fillText(labels[j],a+18,mid+.25);
      }
    }
    ctx.globalAlpha=1;
  }
  function refresh() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    if (document.hidden || !r) return;
    const auto = !reduced.matches && !drag;
    // Present every frame on a 60 Hz display and every other frame at
    // 120/144 Hz. Pointer movement always gets the next animation frame.
    const elapsed = previous === null ? 0 : Math.max(0, now - previous);
    if (!auto || previous === null || elapsed >= 13) {
      if (auto) yaw += Math.min(80, elapsed) * 0.000095;
      draw(now, previous === null ? 50 : elapsed);
      previous = now;
    }
    if (auto) refresh();
  }
  function resize() {
    const size = canvas.clientWidth;
    if (!size) return;
    const px = Math.min(1600, Math.round(size * Math.min(2, devicePixelRatio)));
    if (size * 0.39 === r && canvas.width === px && canvas.height === px) return;
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = canvas.height = px;
    }
    ctx.setTransform(px / size, 0, 0, px / size, px / 2, px / 2);
    r = size * 0.39;
    small = r < 182;
    previous = null;
    refresh();
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (
      drag ||
      !e.isPrimary ||
      e.button !== 0 ||
      Math.hypot(
        e.offsetX - canvas.clientWidth / 2,
        e.offsetY - canvas.clientHeight / 2,
      ) >
        r * 1.1
    )
      return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, pitch };
    canvas.parentElement.classList.add("dragging");
    refresh();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    yaw = drag.yaw + ((e.clientX - drag.x) / r) * 1.3;
    pitch = clamp(drag.pitch + ((e.clientY - drag.y) / r) * 1.1, -1.18, 1.18);
    refresh();
  });
  function release() {
    if (!drag) return;
    drag = null;
    canvas.parentElement.classList.remove("dragging");
    previous = null;
    refresh();
  }
  canvas.addEventListener("lostpointercapture", release);
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = null;
    } else refresh();
  });
  for (const q of [dark, reduced])
    q.addEventListener("change", () => {
      updateTheme();
      previous = null;
      refresh();
    });
  window.addEventListener("resize", resize, { passive: true });
  resize();
})();
