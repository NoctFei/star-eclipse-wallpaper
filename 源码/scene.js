"use strict";
const T=THREE, TAU=Math.PI*2, PI=Math.PI, V=T.Vector3;
const embedded=Boolean(window.chrome?.webview && location.protocol==="file:");
const parameters=new URLSearchParams(location.search);
const still=parameters.has("still");
const renderer=new T.WebGLRenderer({antialias:true, alpha:false, powerPreference:"low-power",preserveDrawingBuffer:still});
renderer.setClearColor(0x030710);
document.body.appendChild(renderer.domElement);
const scene=new T.Scene(), camera=new T.PerspectiveCamera(37.3,1,10,5100);
camera.position.z=1600;
const loader=new T.TextureLoader();
let ready=false, halted=false, hidden=false, seed=81927, now=0;
// 空闲时降低渲染分辨率，鼠标或动画输入恢复全分辨率。
let reducedQuality=false;
const wake={value:0}, light={value:0}, opened={value:1}, time={value:0}, gaze={value:new T.Vector2()};
// 以瞳孔为原点投射光效，旋涡、星芒、折射波都跟随当前相机的投影。
const opticalCenter={value:new T.Vector2(.5,.5)},phase={value:new T.Vector4()};
const surge={value:new T.Vector4()},voltage={value:new T.Vector4()};
const opticalFunctions=`
    uniform vec2 pupilUV;
    uniform vec4 phase;
    uniform vec4 surge;
    // 用指数衰减保留纤细亮边，同时让光晕自然过渡。
    float peak(float x){return exp(-abs(x));}
    // 叠加不同频率的波形，给弧线和光带加上细小的褶皱。
    float fold(float x){return sin(x)+.46*sin(2.71*x+2.4)+.21*sin(6.3*x+3.6)+.11*sin(15.3*x);}
    // 以方向向量采样湍流，使日冕和冲击波首尾衔接。
    float gust(vec2 n,float t){
        return .56*sin(n.x*13.+sin(n.y*11.+t)+t)+.23*sin(n.y*34.+sin(n.x*21.+t*1.7)-t)
             +.13*sin(n.x*83.+n.y*41.+3.*t)+.07*sin(n.y*161.-n.x*71.+t*2.);
    }
    // 有限宽度的衍射星芒，轴向光束随视距衰减，避免整屏泛白。
    float crosslight(vec2 xy,float scale){
        vec2 q=abs(xy)/scale;
        return peak(q.x*3.1)*peak(q.y*615.)+.43*peak(q.x*7.)*peak(q.y*106.)
             +.61*peak(q.x*530.)*peak(q.y*11.)+.32*peak(q.x*160.)*peak(q.y*19.);
    }
    // 模拟倾斜的吸积盘。远侧绕过暗核上沿，近侧横穿下半部，盘内的亮丝转得更快。
    vec3 accretion(vec2 p,float r,float t,vec3 tint,vec3 hot){
        vec2 q=mat2(.985,-.173,.173,.985)*p;
        float farSide=smoothstep(-.003,.003,q.y);
        float shadow=mix(.034,.092,farSide);
        float bend=1.-shadow*shadow/max(.0001,r*r);
        vec2 plane=vec2(q.x,q.y*max(bend,0.)*8.4);
        float orbit=length(plane);
        float mask=smoothstep(shadow-.003,shadow+.012,r)*(1.-smoothstep(.23,.45,orbit));
        float azimuth=atan(plane.y,plane.x+.00001)-t*1.3/(orbit+.12);
        float spiral=orbit+.002*sin(3.*azimuth+orbit*83.)+.0015*sin(7.*azimuth-33.*orbit);
        float filaments=.53+.27*sin(spiral*303.+.9*sin(azimuth*4.))+.2*sin(spiral*778.+sin(azimuth*5.));
        float ridge=peak((spiral-.165)*36.);
        float haze=peak((orbit-.192)*12.);
        float sparks=.76+.24*cos(2.*azimuth+orbit*61.);
        float light=mask*sparks*(1.-.43*q.x/(orbit+.02));
        return light*(tint*(haze*.78+filaments*ridge*1.9)+hot*ridge*(.29+filaments*.84));
    }
    // 绘制向瞳孔收拢的电弧、日冕与满能星芒，颜色随当前主题变化。
    vec3 plasma(vec2 p,float r,vec2 n,vec3 tint,vec3 hot){
        float t=phase.w,attract=phase.x,seal=phase.y,flash=surge.x;
        float ripple=gust(n,t*1.45);
        float theta=atan(n.y,n.x);
        float rim=.022+.036*attract+.028*seal+.003*sin(t*2.7);
        rim+=.003*ripple;
        float radial=r-rim;
        float gas=gust(n,t*.54-radial*21.);
        float ray=pow(.5+.5*sin(53.*theta-4.*t+17.*gas),5.);
        float fire=peak(radial*73./(1.22+.40*gas+.26*ray));
        float edge=peak(radial*506.);
        float corona=peak((radial-.006*gas-.0018*ray)*173.);
        float center=peak(r*82.);
        float star=seal+1.25*flash;
        float power=attract*(1.-.72*seal);
        vec3 glow=tint*(fire*.74+corona*.67)*power+hot*(.85*edge*power);
        // 六束带分叉的等离子流围绕暗核聚合，头部沿弧线运动，收束后保留少量余辉。
        if(attract>.001 && r<.64){
            float arc=0.;
            for(int k=0;k<6;k++){
                float f=float(k);
                float a=theta-f*1.04719755-t*.35-1.26*log(max(r,.04)*9.);
                float z=fold(16.*r+f*1.94+t*1.83);
                float width=.00085+.0018*(.5+.5*sin(f+t*1.65));
                // 将扰动放进角度，让跨过极坐标接缝的弧线保持连续。
                float noiseShift=.007*z+.0017*fold(77.*r-t*4.+f);
                float path=abs(sin(.5*a+noiseShift/max(r,.04))*r);
                float head=fract(t*.67+f*.479);
                float run=1.-smoothstep(.08,.54,abs(r-(.48-.48*head)));
                run*=smoothstep(0.,.075,min(head,1.-head));
                float strength=(.6+.4*cos(f*1.3+2.*t))*run;
                arc+=(peak(path/width)+.32*peak(path*93.))*strength;
            }
            glow+=(tint*.98+hot*.58)*arc*power*smoothstep(.024,.084,r)*(1.-smoothstep(.29,.59,r));
        }
        if(seal>.001 && r<.49){
            glow+=accretion(p,r,t,tint,hot)*seal*(1.-flash*.85);
            glow+=(hot*.68+tint*.88)*peak((r-.088-.0016*ripple)*472.)*seal;
        }
        float pulse=.9+.1*sin(t*4.);
        float arms=crosslight(p,1.16)*1.14+crosslight(mat2(.707,.707,-.707,.707)*p,.42)*.61;
        glow+=(hot*center*2.7+hot*arms*.79+tint*(peak(r*13.)*.71+peak(r*42.)))*star*pulse;
        glow+=hot*(.24+flash)*power*center;
        glow+=tint*peak(abs(p.y)*179.)*peak(abs(p.x)*2.6)*(.35*power+.47*star);
        return glow;
    }
`;
const warpBefore=`
        // 按屏幕高度校正横向距离，避免在超宽屏上把波面拉成椭圆。
        vec2 ratio=vec2(pixel.y/pixel.x,1.);
        vec2 p=(v-pupilUV)*ratio;
        float r=max(.00001,length(p));
        vec2 dir=p/r;
        float lens=phase.x,seal=phase.y,impact=surge.x;
        vec2 st=v;
        float crest=0.,mist=0.;
        if(phase.z>0.){
            float elapsed=phase.z;
            float front=.045+1.19*(1.-exp(-elapsed*2.85));
            float delta=r-front+.009*gust(dir,elapsed*4.);
            float recoil=surge.z;
            crest=(peak(delta*220.)+.26*peak((delta+.018)*320.))*recoil;
            mist=peak(delta*37.)*recoil;
            // 波前压缩，波后恢复，折射随扩散衰减。
            st+=dir/ratio*(.054*mist-.026*recoil*peak((delta+.039)*60.));
        }
        if(lens>.001){
            float a=lens*(1.-.67*seal)*.27*exp(-r*4.6)*sin(6.*r+1.2);
            st+=(mat2(cos(a),sin(a),-sin(a),cos(a))*p-p)/ratio;
        }
        // 不透明表面的透明度通道存放材质类型，金属、玻璃和虹膜可分别调色。
        vec4 surfaceColor=texture2D(src,st);
        vec3 c=surfaceColor.rgb;
        if(mist+impact>.001){
            vec2 offset=dir/ratio*(mist*.016+.004*impact);
            c.r=texture2D(src,st+offset).r;
            c.b=texture2D(src,st-offset).b;
        }
`;
const warpAfter=`
        if(phase.x+phase.y+surge.x+surge.z>.001){
            vec3 tint=vec3(1.,.085,.008)*weights.x+vec3(.69,.055,.045)*weights.y+vec3(1.,.063,.36)*weights.z+vec3(.79,.043,.085)*weights.w;
            vec3 hot=vec3(1.,.72,.37)*weights.x+vec3(.81,.89,1.)*weights.y+vec3(1.,.69,.79)*weights.z+vec3(1.,.71,.76)*weights.w;
            tint+=vec3(.024,.54,1.)*tones.x+vec3(1.,.245,.45)*tones.y+vec3(.66,.81,1.)*tones.z+vec3(.008,.91,.68)*tones.w;
            hot+=vec3(1.,.83,.48)*tones.x+vec3(1.,.86,.78)*tones.y+vec3(1.,.986,.97)*tones.z+vec3(.98,.88,.51)*tones.w;
            float shade=1.-.54*lens-.26*seal;
            outColor*=max(.095,shade);
            // 蓄满时将黑色瞳孔扩成日食，仅保留日冕与星芒的高光。
            float hole=1.-smoothstep(.018,.033+.047*lens,r);
            outColor*=1.-.94*hole*lens;
            outColor+=plasma(p,r,dir,tint,hot);
            outColor+=crest*(hot+tint*.6)+mist*tint*.46;
            outColor+=impact*(hot*peak(r*4.)*.91+tint*peak(r*1.7)*.27);
        }
`;
const input={x:0,y:0,down:false,lastMove:0};
const pose={x:0,y:0,ax:0,ay:0,blink:-1,next:4.1};
const sky=loader.load("CLOUD_DATA"), fibers=loader.load("EYE_DATA"), chapel=loader.load("CHAPEL_DATA");
const ocean=loader.load("OCEAN_DATA");
// 形态与配色独立插值，快速切换时从当前姿态继续，不打断跟随与蓄力。
let form=0;
const shade=new T.Vector4(1,0,0,0),targetShade=shade.clone();
// 第二组权重依次是星海蓝、奶桃粉、月白、翡翠青。两组始终一起过渡。
const tones=new T.Vector4(0,0,0,0),targetTones=tones.clone();
const shapeWeights=new T.Vector4(1,0,0,0),targetShape=shapeWeights.clone();
let classic=0;
const skyMix={value:0};
sky.colorSpace=T.NoColorSpace;
fibers.wrapS=T.RepeatWrapping;
fibers.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
const background=new T.Mesh(new T.PlaneGeometry(4100,2306),new T.ShaderMaterial({
    uniforms:{tex:{value:sky},glass:{value:chapel},deep:{value:ocean},chapelMix:skyMix,tones:{value:tones},awake:wake,tick:time,dir:gaze},depthWrite:false,
    vertexShader:"varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:`
    varying vec2 v;uniform sampler2D tex,glass,deep;uniform float chapelMix;uniform vec4 tones;uniform float awake;uniform float tick;uniform vec2 dir;
    // 彩窗保持直立，云层与星尘独立运动，避免窗框随星云扭曲。
    void main(){
        vec2 st=(v-.5)*vec2(1.7778,1.);
        float r=length(st),a=atan(st.y,st.x);
        vec2 uv=v+vec2(.0028*cos(a*4.+tick*.2),.0034*sin(a*3.+tick*.23))+.002*dir;
        vec3 c=texture2D(tex,uv).rgb;
        float caustic=exp(-abs(r-.353-.013*sin(5.*a+tick*.54)-.016*cos(3.*a+tick*.3))*102.);
        c+=vec3(.71,.09,.014)*caustic*(.18+.74*c.r);
        c*=.73+.34*awake;
        // 星海蓝直接使用保留的蓝金星云。新配色按星云明暗分级，恒星保留独立亮点。
        float total=dot(tones,vec4(1.));
        vec3 night=vec3(0.);
        if(total>.0001){
            vec3 dust=texture2D(deep,uv).rgb;
            float m=dot(dust,vec3(.21,.43,.36));
            float soft=exp(-2.65*r*r);
            float pearl=smoothstep(.16,.88,m);
            vec3 milk=mix(vec3(.411,.185,.258),vec3(.956,.664,.713),.32+.49*soft+.44*m);
            milk+=vec3(.16,.32,.26)*pearl+vec3(.164,.158,.138)*m;
            vec3 snow=vec3(.017,.026,.048)+vec3(.55,.626,.72)*m+vec3(.22,.19,.18)*pearl;
            vec3 jade=vec3(.002,.022,.026)+vec3(.018,.74,.64)*m+vec3(.66,.41,.32)*pearl;
            night=(dust*tones.x+milk*tones.y+snow*tones.z+jade*tones.w)*(1.+.2*awake);
        }
        if(chapelMix>.0001){
            vec2 coord=(v-.5)*1.17+.5+dir*vec2(.012,.008);
            vec3 pane=texture2D(glass,coord).rgb;
            float fog=.24+.62*smoothstep(.19,.5,coord.y)*(1.-smoothstep(.24,.5,abs(coord.x-.5)));
            float value=max(pane.r,pane.g);
            vec3 glassColor=vec3(.09,.406,.94)*tones.x+vec3(.99,.4,.49)*tones.y+vec3(.76,.819,.93)*tones.z+vec3(.03,.785,.59)*tones.w;
            vec3 lightGlass=glassColor*value+vec3(.76,.36,.36)*tones.y*(.22+.18*value);
            night=mix(night,lightGlass*(.88+awake*.4)+night*fog,chapelMix);
            c=mix(c,pane*(.85+awake*.42)+c*fog,chapelMix);
        }
        gl_FragColor=vec4(c*(1.-total)+night,0.);
    }`}));
background.position.z=-1470;
background.renderOrder=-100;
scene.add(background);

// 用固定种子布置星尘，让离线版和桌面版的每颗星保持一致。
function rnd(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
// 统一缓入缓出曲线，便于定时眨眼和蓄力。
function smooth(x){x=Math.min(1,Math.max(0,x));return x*x*(3-2*x);}
// 创建独立旋转的机械组件，所有坐标均以星盘中心为原点。
function group(parent,z=0){
    const child=new T.Group();
    parent.add(child);
    child.position.z=z;
    return child;
}
const stage=group(scene), frame=group(stage), shell=group(frame), rear=group(frame,-175);
const sphereGroup=group(frame), halo=group(rear);
const garnet=[.52,.195,.175], pearl=[.96,.761,.693], dark=[.095,.061,.084], ruby=[.73,.05,.015], scarlet=[1,.041,.005];

// 金属在三维相机空间反射三条不同色温的软光箱。使用局部切线法线保留倒角亮边。
const metalVS=
"varying vec3 N;varying vec3 P;varying vec3 C;varying vec2 uv0;"+
"attribute vec3 dye; uniform float open;uniform float awake;"+
"void main(){vec3 p=position; vec3 normal0=normal; uv0=uv;"+
"\n#ifdef LID\n"+
"float q=1.-open; p.y-=uv.y*q; normal0.y*=1.-q*0.44;\n#endif\n"+
"#ifdef USE_INSTANCING\np=(instanceMatrix*vec4(p,1.)).xyz;normal0=mat3(instanceMatrix)*normal0;\n#endif\n"+
"vec4 mv=modelViewMatrix*vec4(p,1.);P=mv.xyz;N=normalMatrix*normal0;C=dye;gl_Position=projectionMatrix*mv;}";
const metalFS=String.raw`
varying vec3 N;varying vec3 P;varying vec3 C;varying vec2 uv0;
uniform float awake;
uniform float light;
uniform float time;
uniform vec4 voltage;
uniform vec4 palette;
uniform float chapelMix;
float strip(float x,float p,float w){return exp(-pow(abs(x-p)/w,2.));}
// 根据配色改变合金的反射颜色，保持宝石的红色与冷银边缘分离。
void main(){
    vec3 n=normalize(N);
    vec3 view=normalize(-P);
    if(dot(n,view)<0.)n=-n;
    vec3 r=reflect(-view,n);
    float f=pow(1.-max(0.,dot(view,n)),3.);
    float y=r.y+.20*r.x+.073*sin(r.z*12.+r.x*4.);
    float l=.085+.38*max(0.,dot(n,normalize(vec3(-.4,.7,.42))))+.13*(r.y+.5);
    l+=.93*strip(y,.37,.159)+.57*strip(y,.67,.052)+.85*strip(y,-.51,.055)+.55*strip(y,-.78,.084);
    l+=.36*strip(r.x+.42*r.y,-.43,.055)+.29*strip(r.x+.28*r.y,.82,.045);
    l+=.22*f;
    vec3 col=C*max(.045,l*.81);
    col+=vec3(.58,.035,.012)*pow(max(0.,dot(r,normalize(vec3(.72,-.46,.43)))),20.)*.85;
    col+=vec3(1.,.76,.62)*pow(max(0.,dot(r,normalize(vec3(-.56,.58,.54)))),42.)*.8;
    col+=vec3(.86,.68,.63)*max(0.,l-.95)*.42;
    col+=.30*vec3(.87,.041,.016)*f;
    col+=vec3(.25,.018,.007)*awake;
    col+=light*vec3(.29,.055,.028);
    float silver=max(palette.w,chapelMix*.71)*smoothstep(.08,.32,C.g/max(C.r,.001));
    col=mix(col,vec3(1.,.84,.94)*(.71*col.r+.35*col.g)+vec3(.12,.08,.12)*f,silver*.88);
    #ifdef GLOW
       col=C*(.92+.11*sin(time*2.+uv0.x*18.))+vec3(.34,.28,.15)*awake;
    #endif
    // 让光带沿翼片和眼睑的纹理坐标传播，释放时方向反转。
    #if defined(WING) || defined(LID)
        float length0=uv0.x;
        float delay=0.;
        #ifdef WING
            delay=0.19*float(WING);
        #else
            length0=2.*abs(uv0.x-.5);
            delay=.49;
        #endif
        float phase0=voltage.x*1.73+length0*.83-delay;
        float energy=pow(.5+.5*cos(phase0*6.2831853),7.)*voltage.y;
        float reverse=exp(-abs(voltage.z*2.22-length0-delay*.57)*10.)*voltage.w;
        col+=vec3(1.45,.74,.28)*(energy+reverse*1.2);
    #endif
    // 用材质本身的色相标记合金。金属反射高光不能把宝石误染成金色。
    gl_FragColor=vec4(col,mix(1.,.55,smoothstep(.105,.28,C.g/max(.001,C.r))));
}
`;
// 共用材质实例，镜框和静态轨道以独立顶点色合并绘制。
function alloy(defines={}){
    return new T.ShaderMaterial({vertexShader:metalVS,fragmentShader:metalFS,defines,
      side:T.DoubleSide,uniforms:{open:opened,awake:wake,light,time,voltage,palette:{value:shade},chapelMix:skyMix}});
}
const metal=alloy(), shine=alloy({GLOW:1}), lid=alloy({LID:1}), seam=alloy({LID:1,GLOW:1});
// 给几何体写入局部色调，颜色按显示色域调制。
function dye(geom,color){
    const c=new Float32Array(geom.attributes.position.count*3);
    for(let i=0;i<c.length;i+=3)c.set(color,i);
    geom.setAttribute("dye",new T.BufferAttribute(c,3));
    return geom;
}
// 把共用坐标系的零件按材质合批，保留各自法线和材质色。
function assemble(parent,parts,mat=metal){
    let length=0;
    for(const g of parts)length+=g.index?g.index.count:g.attributes.position.count;
    const geo=new T.BufferGeometry();
    for(const [key,n] of [["position",3],["normal",3],["dye",3],["uv",2]]){
        const dst=new Float32Array(length*n);
        let pos=0;
        for(const g of parts){
            const v=g.attributes[key]?.array, ids=g.index?.array;
            if(!ids){if(v)dst.set(v,pos);pos+=g.attributes.position.count*n;continue;}
            for(let k=0;k<ids.length;k++){
                if(v)for(let d=0;d<n;d++)dst[pos+d]=v[ids[k]*n+d];
                pos+=n;
            }
        }
        geo.setAttribute(key,new T.BufferAttribute(dst,n));
    }
    const obj=new T.Mesh(geo,mat);
    parent.add(obj);
    return obj;
}
// 生成轴承环，短圆弧端部为刻度与导光条留出空隙。
function ring(r,t,z,color,start=0,len=TAU,segments=0){
    return dye(new T.TorusGeometry(r,t,8,segments||Math.max(16,Math.round(len*28)),len).rotateZ(start).translate(0,0,z),color);
}
// 生成真三维椭圆珠和轴钉。
function bead(x,y,z,w,h,d,color,s=12){
    return dye(new T.SphereGeometry(1,s,Math.max(6,s/2)).scale(w,h,d).translate(x,y,z),color);
}
// 在一圈刻度上放置不同间隔的指示线。
function scaleMarks(parts,r,z,count,major,minor,width,c){
    for(let i=0;i<count;i++){
        const a=i*TAU/count,l=i%6===0?major:i%3===0?minor*1.46:minor;
        parts.push(dye(new T.BoxGeometry(i%6===0?width*1.8:width,l,2.5).translate(0,r-l/2,z).rotateZ(a),c));
    }
}
// 创建具有折面的水晶和底座，赋予两面对称的光照差异。
function jewel(parts,x,y,z,w,h,d,angle=0){
    for(const [l,s,c] of [[0,1.17,garnet],[3,1.04,dark],[5,.91,scarlet]]){
        parts.push(dye(new T.OctahedronGeometry(1,0).scale(w*s,h*s,d).rotateZ(angle).translate(x,y,z+l),c));
    }
}
// 生成发光精灵，光斑与星芒使用不同的衰减函数，深度测试保证前后遮挡。
function radial(star){
    const c=document.createElement("canvas");
    c.width=c.height=256;
    const g=c.getContext("2d");
    const p=g.createImageData(256,256);
    for(let i=0;i<256*256;i++){
        let x=i%256/128-1,y=Math.floor(i/256)/128-1,r=Math.sqrt(x*x+y*y);
        let a=star?Math.exp(-9*r)+.74*Math.exp(-118*Math.abs(x)-5*Math.abs(y))+.76*Math.exp(-100*Math.abs(y)-4*Math.abs(x)):Math.pow(Math.max(0,1-r),3.4);
        p.data.set([255,255,255,Math.min(255,255*a)],i*4);
    }
    g.putImageData(p,0,0);
    return new T.CanvasTexture(c);
}
const spots=[radial(false),radial(true)];
// 加色精灵只修改颜色，保留下方物体的材质标记。按主题更新光源，不把红色残留在蓝色虹膜上。
const additive={blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneFactor,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor};
const lamps=[];
// 以加色混合模拟镜片上的反光和体积光。
function flare(parent,x,y,z,w,h,c,p=1,star=0){
    const m=new T.SpriteMaterial({map:spots[star],opacity:p,color:c,...additive,transparent:true,depthWrite:false});
    lamps.push({m,original:m.color.clone(),glint:m.color.g>.22});
    const s=new T.Sprite(m);
    s.position.set(x,y,z);
    s.scale.set(w,h,1);
    parent.add(s);
    return s;
}
const backGlow=flare(stage,0,0,-475,2360,1780,0xff0904,1.24);
const nova=flare(frame,0,0,272,1440,1050,0xff3810,0);
const lensBloom=flare(frame,0,0,240,910,660,0xe20b03,.18);
const garnetBloom=flare(stage,0,0,-300,1650,1500,0xc80701,.24);
// 眼球本身是连续球面，纹理按视线反向旋转采样，瞳孔跟着视角自然缩短。
const eyeMaterial=new T.ShaderMaterial({
  uniforms:{look:gaze,fibers:{value:fibers},open:opened,awake:wake,light,time,phase,surge,tones:{value:tones}},
  vertexShader:"varying vec3 n;varying vec3 v; void main(){n=normal;v=(modelViewMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*vec4(v,1.);}",
  fragmentShader:`
  uniform vec2 look;
  uniform sampler2D fibers;
  uniform float open,awake,light,time;
  uniform vec4 phase,surge,tones;
  varying vec3 n;varying vec3 v;
  float sat(float x){return clamp(x,0.,1.);}
  float disk(float x,float center,float thickness){return 1.-smoothstep(thickness*.64,thickness,abs(x-center));}
  mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
  // 同一份虹膜纹理提供放射纤维。原始蓝金内圈单独保留，避免全局滤色破坏层次。
  void main(){
    vec3 normal0=normalize(n),d=normal0;
    float lid=.822*open*pow(max(.001,cos(n.x*.822)),1.38);
    if(abs(n.y)>lid+.009)discard;
    d.xz=turn(look.x)*d.xz;
    d.yz=turn(look.y)*d.yz;
    vec2 polar=d.xy;
    float r=length(polar),u=atan(d.y,d.x)/6.283185+.5;
    float pupil=.181+.011*sin(time*1.6)-.092*awake+.15*phase.x+.18*phase.y-.065*surge.x+.098*tones.y;
    float outer=.663+.052*awake;
    float y=clamp((r-pupil)/(outer-pupil),0.,.999);
    // 虹膜纤维由外向内旋紧，爆发时产生反向回旋。
    float torsion=(.18*phase.x-.13*surge.x)*(1.-y)*(1.-y);
    vec3 iris=texture2D(fibers,vec2(fract(u+torsion+.044*min(phase.w,3.75)*phase.x),1.-y)).rgb;
    vec3 raw=iris;
    float extra=dot(tones,vec4(1.));
    vec3 col=vec3(.010,.002,.011)+vec3(.106,.016,.021)*d.z*.21;
    if(d.z>0.){
        float q=1.-smoothstep(outer-.008,outer,r);
        float q0=dot(iris,vec3(.46,.36,.18));
        iris=vec3(pow(q0,.87)*1.36+.14*iris.b,pow(q0,2.56)*.31+.035+iris.r*.24,pow(q0,3.)*.19+.012+.024*iris.g);
        vec3 hot=iris*vec3(1.49,1.85,1.1)+iris.r*vec3(.23,.074,.024);
        iris=mix(iris,hot,awake*.89);
        col=mix(col,iris*(.92+light*.48),q);
        col=mix(vec3(.001,.001,.004),col,smoothstep(pupil-.007,pupil,r));
        col+=vec3(1.,.42,.12)*disk(r,pupil+.004,.006);
        col+=vec3(1.,.094,.016)*disk(r,outer-.004,.005)*.98;
        col+=vec3(.55,.26,.19)*disk(r,outer+.038,.008);
        col+=vec3(.85,.52,.37)*disk(r,outer+.091,.003);
        float bars=step(.64,sin(6.283185*u*126.+time*.86));
        col+=vec3(.6,.32,.25)*bars*disk(r,outer+.066,.013);
        col+=vec3(.89,.024,.006)*exp(-abs(r-outer)*17.)*.34;
        col+=vec3(1.,.19,.016)*exp(-abs(r-pupil)*37.)*.44;
        if(extra>.0001){
            float glow=dot(raw,vec3(.27,.44,.29));
            float ringLight=exp(-abs(r-pupil)*35.);
            float ink=smoothstep(pupil-.007,pupil+.006,r);
            vec3 gold=vec3(1.,.71,.29);
            vec3 lake=raw*vec3(1.08,1.075,1.086);
            vec3 peach=mix(vec3(.89,.21,.415),vec3(.99,.78,.688),smoothstep(.213,.926,glow));
            peach*=.66+.294*smoothstep(.06,.78,glow)+.11*max(0.,-d.y);
            vec3 snow=mix(vec3(.088,.134,.218),vec3(1.,1.018,1.055),smoothstep(.13,.87,glow));
            vec3 jade=mix(vec3(.002,.105,.104),vec3(.024,1.11,.86),smoothstep(.125,.665,glow));
            jade+=vec3(.81,.39,.17)*smoothstep(.61,.93,glow);
            jade=mix(jade,raw*vec3(1.22,.98,.61),1.-smoothstep(.032,.16,y));
            vec3 silk=tones.x*lake+tones.y*peach+tones.z*snow+tones.w*jade;
            vec3 dark=tones.x*vec3(.004,.052,.093)+tones.y*vec3(.175,.036,.079)+tones.z*vec3(.017,.025,.04)+tones.w*vec3(.002,.044,.05);
            vec3 edge=gold*(tones.x+tones.w)+vec3(1.,.81,.74)*tones.y+vec3(.9,.947,1.)*tones.z;
            vec3 limbal=vec3(.056,.54,.97)*tones.x+vec3(.87,.25,.395)*tones.y+vec3(.72,.79,.91)*tones.z+vec3(.081,.84,.62)*tones.w;
            vec3 toned=mix(dark*1.12+limbal*.046,silk*(1.+.53*awake+.37*light),q);
            toned=mix(dark,toned,ink);
            toned+=edge*(1.12*disk(r,pupil+.003,.007)+.39*ringLight);
            toned+=limbal*(disk(r,outer+.004,.006)+.45*exp(-abs(r-outer)*17.));
            toned+=edge*(.81*disk(r,outer+.039,.007)+.69*disk(r,outer+.093,.004)+bars*.69*disk(r,outer+.067,.013));
            // 奶桃粉保留柔和的玫粉微光，不叠加图案高光遮挡瞳孔。
            toned+=tones.y*vec3(1.,.665,.71)*exp(-length(d.xy-vec2(.103,-.115))*28.);
            col=col*(1.-extra)+toned;
        }
    }
    float f=pow(1.-max(dot(normal0,normalize(-v)),0.),3.);
    vec3 rim=mix(vec3(.51,.025,.015),vec3(1.,.12,.01),awake);
    rim=rim*(1.-extra)+vec3(.05,.51,.91)*tones.x+vec3(.95,.55,.58)*tones.y+vec3(.65,.74,.85)*tones.z+vec3(.03,.64,.51)*tones.w;
    col+=rim*(pow(1.-normal0.z,2.)*.65+f*.57);
    col+=vec3(.23,.09,.074)*exp(-abs(normal0.y-.49+normal0.x*.11)*17.)*sat(-normal0.x*3.);
    col*=.21+.79*smoothstep(-.02,.19,lid-abs(normal0.y));
    vec2 a=(normal0.xy-vec2(-.346,.382))*turn(.52);
    col+=vec3(1.,.85,.72)*exp(-length(a*vec2(6.,12.))*1.6);
    col+=vec3(.82,.92,1.)*pow(sat(1.-length(a*vec2(14.,31.))),1.2);
    col+=vec3(.55,.76,1.)*exp(-length((normal0.xy-vec2(-.23,.44))*59.));
    col+=vec3(.26,.072,.052)*pow(sat(1.-length((normal0.xy-vec2(.38,-.45))*5.)),2.);
    col+=rim*light*.12;
    gl_FragColor=vec4(col,.2);
  }`
});
const ball=new T.Mesh(new T.SphereGeometry(212,120,80),eyeMaterial);
sphereGroup.add(ball);
// 眼眶由可变曲率的立体金属轨、导光线和暗色叶片构成。眨眼时只有上下曲率发生变化。
function arch(sign,offset,thick,depth,color,shape=0){
    const pts=[],normals=[],uv=[],idx=[];
    const N=128,M=10;
    for(let i=0;i<=N;i++){
        const t=i/N,x=(t*2-1)*405,k=Math.sin(PI*t),slope=Math.cos(PI*t)*.83;
        const height=174*Math.pow(k,1.38), shift=offset*k**.68+shape*Math.sin(3*PI*t)*k;
        const z=226-188*(x/405)**2+depth;
        for(let j=0;j<=M;j++){
            const a=j*TAU/M,c=Math.cos(a),s=Math.sin(a),w=thick*(.24+.76*k**.35);
            pts.push(x-w*slope*c,sign*(height+shift+w*c),z+w*s);
            normals.push(-slope*c+.63*x/405*s,sign*c,s);
            uv.push(t,sign*height);
            if(j<M&&i<N){
                const p=i*(M+1)+j;
                idx.push(p,p+1,p+M+1,p+1,p+M+2,p+M+1);
            }
        }
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.Float32BufferAttribute(pts,3));
    geo.setAttribute("normal",new T.Float32BufferAttribute(normals,3));
    geo.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
    geo.setIndex(idx);
    return dye(geo,color);
}
const arches=[],edges=[],temples=[],strap=[];
for(const s of [-1,1]){
    for(const [offset,r,z,c,shape] of [[17,21,-18,dark,0],[0,6,1,garnet,0],[9,2,3,pearl,0],[25,10,2,garnet,4],[53,4,-3,pearl,19],[62,6,-9,garnet,-11],[80,1.5,-9,garnet,8],[39,2.5,6,garnet,-17],[34,3,7,pearl,7]]){
        arches.push(arch(s,offset,r,z,c,shape));
    }
    edges.push(arch(s,14,1.5,5,scarlet),arch(s,43,1.4,3,ruby,-11));
    const px=283*s;
    temples.push(bead(px,0,76,77,72,23,dark,34));
    for(const [r,t,z,c] of [[63,5,105,garnet],[55,2,111,pearl],[50,4,113,dark],[40,2,115,garnet],[30,3,120,garnet]]){
        temples.push(ring(r,t,z,c,0,TAU,80).translate(px,0,0));
    }
    jewel(temples,px,0,137,19,38,17);
    for(let i=0;i<24;i++){
        let a=i*PI/12;
        temples.push(bead(px+46*Math.cos(a),46*Math.sin(a),119,2.45,2.45,3,pearl,7));
    }
    for(let i=0;i<4;i++){
        const xx=(351+18*i)*s;
        strap.push(dye(new T.OctahedronGeometry(1).scale(17,33-i*7,13).translate(xx,0,96-i*6),i%2?pearl:garnet));
    }
    flare(frame,px,0,163,145,145,0xff2404,.72);
    flare(frame,px-5,9,163,78,78,0xffe4c6,.97,1);
}
assemble(shell,arches,lid);
assemble(shell,edges,seam);
assemble(shell,[...temples,...strap]);
// 背部黄道盘分两层反转，外层以金属刻度、珠钉和镂空星芒标记方位。
const plates=[],accents=[],turntable=group(rear,-7);
for(let [r,w,z,c] of [[229,7,33,dark],[240,2,40,pearl],[254,3,40,garnet],[286,15,3,dark],[283,4,21,garnet],[298,4.6,18,pearl],[318,2,12,pearl],[342,11,0,dark],[334,2.2,17,garnet],[348,4,21,garnet],[355,1.2,14,pearl],[392,1.5,0,garnet],[399,1.1,2,garnet],[414,2.4,4,garnet],[442,1.1,-4,garnet]]){
    plates.push(ring(r,w,z,c));
}
for(const r of [262,327,378,409]) accents.push(ring(r,1.25,24,scarlet));
for(const [r,n,l,b,w] of [[279,144,15,6,1.4],[337,120,21,6,1.8],[407,216,23,6,1.3],[440,96,10,3,1.05]]){
    scaleMarks(plates,r,29,n,l,b,w,garnet);
}
for(let i=0;i<24;i++){
    const a=i*PI/12;
    const x=366*Math.cos(a), y=366*Math.sin(a);
    plates.push(ring(377,3.7,17,garnet,a+.022,PI/12-.044,20));
    plates.push(ring(311,4.4,26,garnet,a+.036,PI/12-.072,18));
    plates.push(bead(x,y,20,9,9,6,dark));
    plates.push(bead(x,y,26,5.8,5.8,3.9,pearl));
    plates.push(dye(new T.OctahedronGeometry(1).scale(i%3?6:10,i%3?17:37,5).translate(0,423,16).rotateZ(a),i%3?garnet:pearl));
    if(i%3===0)jewel(plates,394*Math.cos(a),394*Math.sin(a),38,10,33,9,a-PI/2);
}
assemble(halo,plates);
assemble(halo,accents,shine);
const clockFace=[];
for(let i=0;i<16;i++){
    const angle=i*PI/8;
    const r=392;
    clockFace.push(ring(86,1.3,0,garnet,0,TAU,72).scale(1,.61,1).translate(0,r,0).rotateZ(angle));
    clockFace.push(ring(94,1,0,pearl,0,TAU,72).scale(1,.86,1).translate(0,r,0).rotateZ(angle));
}
assemble(turntable,clockFace);
// 色彩变换在场景合成后完成，晶体、星尘、眼睑和光环切换时保持一致。

let theme=0,arrival=0,waitingIntro=embedded,launchRequested=false;
const surface=new T.WebGLRenderTarget(1,1,{depthBuffer:true,stencilBuffer:false,samples:Math.min(4,renderer.capabilities.maxSamples||0)});
const outputScene=new T.Scene(),screenCam=new T.OrthographicCamera(-1,1,1,-1,0,1);
const finishMat=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{src:{value:surface.texture},weights:{value:shade},tones:{value:tones},pixel:{value:new T.Vector2()},burst:{value:0},phase,surge,pupilUV:opticalCenter},
    vertexShader:"varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader:`
    uniform sampler2D src;
    uniform vec4 weights,tones;
    uniform vec2 pixel;
    uniform float burst;
    varying vec2 v;
    ${opticalFunctions}
    // 红色通道控制光量，分开映射玻璃、金属和高光，防止暖色高光偏紫或偏橙。
    void main(){
        ${warpBefore}
        vec3 aura=vec3(0.);
        for(int i=0;i<6;i++){
            float a=float(i)*1.04719755;
            vec2 d=vec2(cos(a),sin(a))*pixel;
            aura+=max(texture2D(src,st+3.5*d).rgb-.47,0.)*.053;
            aura+=max(texture2D(src,st+9.*d).rgb-.47,0.)*.045;
        }
        c+=aura;
        float h=max(c.r,max(c.g,c.b)),heat=max(0.,c.r-c.g);
        float w=min(c.r,min(c.g,c.b));
        float d=length((v-.5)*vec2(1.26,1.));
        vec3 red=c*vec3(1.04,.94,.94);
        vec3 coal=vec3(.49,.54,.64)*pow(h,1.54)*.63+vec3(.63,.69,.79)*w;
        coal*=1.-.82*clamp(heat,0.,1.);
        coal+=vec3(.66,.038,.003)*pow(smoothstep(.7,1.07,c.r),2.)*max(.0,1.-c.b);
        coal+=vec3(.55,.14,.012)*smoothstep(.24,.81,c.g)*heat;
        // 芭比粉以玫红为底，亮面推向奶油粉。蓝通道只随红色与白光增长。
        float gleam=clamp(.75*c.g+.25*w,0.,1.);
        vec3 rose=vec3(1.13,.076,.435)*h+vec3(.12,.86,.54)*gleam;
        rose+=vec3(.08,.058,.045)*smoothstep(.41,1.,h);
        rose+=vec3(.14,.21,.13)*max(h-1.,0.);
        // 绯红压住橙光，低亮度处保留酒红。弱饱和金属反光保持冷银色。
        float silver=smoothstep(.38,.83,w/max(h,.001));
        vec3 crimson=vec3(.82,.078,.208)*h+vec3(.045,.278,.164)*c.g;
        crimson.b-=.132*smoothstep(.48,1.,h)*h;
        crimson+=vec3(.09,.415,.47)*w;
        crimson=mix(crimson,vec3(1.,.81,.9)*h,silver*.9);
        vec3 outColor=red*weights.x+coal*weights.y+rose*weights.z+crimson*weights.w;
        float extra=dot(tones,vec4(1.));
        if(extra>.0001){
            float metal=1.-smoothstep(.12,.36,abs(surfaceColor.a-.55));
            float stepLight=pow(h,.77);
            vec3 bronze=vec3(1.16,.708,.253)*stepLight+vec3(.42,.57,.87)*pow(w,1.12);
            vec3 azure=vec3(.017,.73,1.16)*h+vec3(.89,.58,.38)*gleam;
            vec3 enamel=mix(azure,bronze,metal);
            vec3 sweet=mix(vec3(.37,.092,.168),vec3(1.24,.53,.68),stepLight)+vec3(.14,.41,.29)*gleam;
            sweet=mix(sweet,vec3(.41,.21,.18)+vec3(.71,.706,.61)*stepLight+vec3(.24,.125,.12)*w,metal*.77);
            vec3 lunar=vec3(.82,.89,1.)*stepLight+vec3(.53,.47,.38)*w;
            vec3 gem=vec3(.008,.938,.693)*h+vec3(.74,.49,.42)*gleam;
            gem=mix(gem,bronze,metal*.91);
            vec3 graded=enamel*tones.x+sweet*tones.y+lunar*tones.z+gem*tones.w;
            outColor+=mix(c*extra,graded,smoothstep(.23,.46,surfaceColor.a));
        }
        outColor*=1.-(.55-.25*tones.y)*smoothstep(.41,.88,d);
        outColor+=burst*vec3(.07,.044,.038)*exp(-d*4.);
        ${warpAfter}
        gl_FragColor=vec4(outColor,1.);
    }`
});
outputScene.add(new T.Mesh(new T.PlaneGeometry(2,2),finishMat));
// 行星使用独立球面，边缘的大气辉光随视角变化，背光区保留少量地貌。
const rockMap=loader.load("ROCK_DATA");
rockMap.wrapS=T.RepeatWrapping;
const moons=[];
function moon(x,y,z,size,tilt){
    const body=group(scene,z);
    const mat=new T.ShaderMaterial({
        uniforms:{stone:{value:rockMap},lamp:{value:new V(-x,-y,-size*.95).normalize()}},
        vertexShader:"varying vec3 n;varying vec3 dir;varying vec2 uv0;void main(){uv0=uv;n=normalMatrix*normal;vec4 p=modelViewMatrix*vec4(position,1.);dir=-p.xyz;gl_Position=projectionMatrix*p;}",
        fragmentShader:`
        varying vec3 n;varying vec3 dir;varying vec2 uv0;
        uniform sampler2D stone;uniform vec3 lamp;
        void main(){
          vec3 N=normalize(n);
          float rim=pow(1.-clamp(dot(N,normalize(dir)),0.,1.),2.);
          float terrain=texture2D(stone,uv0*vec2(1.58,1.)).r;
          float incidence=dot(N,lamp)+.12*(terrain-.5);
          float surface=max(0.,incidence);
          vec3 rgb=vec3(.009,.005,.016)+vec3(.02,.014,.024)*terrain;
          rgb+=vec3(.52,.14,.092)*surface*terrain*terrain;
          rgb+=vec3(1.,.131,.044)*rim*smoothstep(-.28,.76,incidence)*1.85;
          rgb+=vec3(.69,.59,.43)*rim*rim*smoothstep(.29,.93,incidence);
          gl_FragColor=vec4(rgb,1.);
        }`});
    const sphere=new T.Mesh(new T.SphereGeometry(size,72,52),mat);
    body.add(sphere);
    body.position.set(x,y,z);sphere.rotation.z=tilt;
    flare(body,0,0,-size*.26,size*4.2,size*4.2,0xff330e,.49);
    moons.push({body,sphere,x,y,z});
}
moon(-1300,566,-966,194,.62);
moon(1207,-490,-782,124,-.28);
moon(976,442,-661,39,1.1);
// 近景陨石使用三种尺度，岩石向内的棱面受星门照亮，前景移动速度高于远处。
const rubble=group(scene);
const stoneGeom=new T.IcosahedronGeometry(1,1);
for(let i=0;i<stoneGeom.attributes.position.count;i++){
    const v=new V().fromBufferAttribute(stoneGeom.attributes.position,i);
    const s=.84+.22*Math.sin(v.x*8.5+v.z*6.4)*Math.cos(5.1*v.y);
    stoneGeom.attributes.position.setXYZ(i,v.x*s,v.y*s,v.z*s);
}
stoneGeom.computeVertexNormals();
const stoneMat=new T.ShaderMaterial({
    vertexShader:"varying vec3 normal0;varying vec3 light0;varying float v;void main(){vec4 vertex=instanceMatrix*vec4(position,1.);normal0=normalize(normalMatrix*mat3(instanceMatrix)*normal);light0=normalize(-vertex.xyz+vec3(0.,0.,210.));v=position.y;gl_Position=projectionMatrix*modelViewMatrix*vertex;}",
    fragmentShader:"varying vec3 normal0;varying vec3 light0;varying float v;void main(){float k=max(dot(normalize(normal0),light0),0.);vec3 base=vec3(.015,.01,.021)+vec3(.038,.017,.029)*abs(v);gl_FragColor=vec4(base+vec3(.67,.094,.039)*pow(k,3.)+vec3(.28,.14,.09)*pow(k,14.),1.);}"});
const bodies=new T.InstancedMesh(stoneGeom,stoneMat,162);
const pebbles=[],helper=new T.Object3D();
for(let j=0;j<bodies.count;j++){
    const side=j%2===0?1:-1;
    const r=485+rnd()*449,z=-594+rnd()*1060;
    const a=(rnd()-.5)*2.64,top=Math.sin(a);
    const x=side*(.6+.4*Math.cos(a))*r,y=top*(264+rnd()*377);
    const size=j<8?17+rnd()*17:1.9+Math.pow(rnd(),4)*15;
    pebbles.push({x:j<8?side*(715+64*(j%4)):x,y:j<8?((j%4)-1.6)*213:y,z:j<8?85+j*25:z,size,turn:rnd()*TAU});
}
bodies.frustumCulled=false;
rubble.add(bodies);
// 星门裂隙的折线和细丝共用一条骨架，按轨道半径错开前后层次。
const vault=group(stage,-250),strands=[];
const crowns=[];
for(const sign of [1,-1]){
    const altar=group(frame,-24);
    const crown=[],trim=[];
    for(let i=-6;i<=6;i++){
        const offset=i*.124;
        const radius=340+30*Math.cos(offset*2);
        const len=(i===0?99: i%3===0?73:48)+5*Math.cos(6*offset);
        const a=offset+(sign<0?PI:0);
        const px=-Math.sin(a)*radius,py=Math.cos(a)*radius;
        const shape=new T.OctahedronGeometry(1,0).scale(i===0?25:13,len*.68,18).translate(0,radius,-6).rotateZ(a);
        crown.push(dye(shape,[.16,.078,.087]));
        for(const k of [-1,1]){
            const p=[new V(-k*4,radius-len*.61,2),new V(k*17,radius+len*.06,11),new V(0,radius+len*.74,2)];
            const arc=new T.TubeGeometry(new T.CatmullRomCurve3(p),13,i===0?3.4:1.7,6);
            crown.push(dye(arc.rotateZ(a),[.87,.54,.47]));
        }
        jewel(crown,px,py,17,i===0?16:6,len*.31,7,a);
        if(i%3===0)flare(altar,px,py,36,118,113,0xff2606,.66,1);
        trim.push(dye(new T.OctahedronGeometry(1).scale(1.5,len*.31,1.4).translate(0,radius+len*.36,15).rotateZ(a),[1,.16,.037]));
    }
    assemble(altar,crown);assemble(altar,trim,shine);crowns.push({altar,sign});
    for(let k=0;k<6;k++){
        const path=[];
        for(let j=0;j<=80;j++){
            const t=j/80,theta=-1.42+t*2.84;
            const r=463+k*17+22*Math.sin(theta*4+k*.8)+5*Math.cos(theta*13+k*.72);
            path.push(new V(Math.sin(theta)*r*1.41,sign*Math.cos(theta)*r*.87,100*Math.sin(4*theta+k*.87)));
        }
        const arc=new T.TubeGeometry(new T.CatmullRomCurve3(path),120,k===0?2.1:.84,4);
        strands.push(dye(arc,k%3===0?[.69,.145,.044]:[.31,.058,.038]));
    }
}
assemble(vault,strands,shine);
// 两侧的弯曲晶羽分为近景和远景。与原来的短翼一起舒展，眼角保留负空间。
const fins=[];
for(const side of [-1,1])for(const up of [-1,1]){
    const bundle=group(frame,-92);
    bundle.position.set(side*310,up*11,-92);
    const shards=[],lit=[];
    for(let i=0;i<6;i++){
        const width=9+12*Math.sin(PI*(i+1)/7),len=415-i*21;
        const amp=48+i*37;
        const curve=[];
        for(let j=0;j<=36;j++){
            const t=j/36;
            curve.push(new V(t*len,amp*t*t+Math.sin(t*PI)*(.31*amp+19),-42*Math.sin(PI*t)+18*i));
        }
        const p=[],uv=[],index=[];
        for(const [j,point] of curve.entries()){
            const t=j/36,w=width*Math.pow(Math.sin(PI*t),.78);
            for(const m of [-1,0,1]){
                p.push(point.x-m*w*.86,point.y+m*w,point.z+(1-Math.abs(m))*w*.95);
                uv.push(t,(m+1)/2);
            }
            if(j)for(let m=0;m<2;m++){const v=j*3+m;index.push(v-3,v-2,v,v-2,v+1,v);}
        }
        const geo=new T.BufferGeometry();
        geo.setIndex(index);
        geo.setAttribute("position",new T.Float32BufferAttribute(p,3));
        geo.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
        geo.computeVertexNormals();
        shards.push(dye(geo,[.36+.035*i,.093,.078]));
        lit.push(dye(new T.TubeGeometry(new T.CatmullRomCurve3(curve),42,1.3,4),[1,.071,.008]));
        const end=curve[36];
        jewel(shards,end.x+16,end.y+6,end.z,4.3,17,5,-1+i*.09);
        if(i%2===0)flare(bundle,end.x,end.y,end.z+10,101,94,0xff3b06,.83,1);
    }
    assemble(bundle,shards);
    assemble(bundle,lit,shine);
    fins.push({bundle,up,side});
}
// 被巨眼推开的星尘以深度差形成冲向观众的轨迹，完成后隐藏整组。
const trails=group(scene),lines=[];
for(let j=0;j<278;j++){
    const a=TAU*rnd(),r=120+520*rnd(),w=.55+rnd()*1.42;
    lines.push(dye(new T.OctahedronGeometry(1).scale(w,12+rnd()*88,1).translate(0,r,-220+rnd()*590).rotateZ(a),j%3?[1,.099,.015]:[1,.65,.44]));
}
assemble(trails,lines,shine);
const dawn=flare(scene,0,0,369,1620,120,0xff6336,0,1);
// 由鼠标方向驱动分层视差。开场先看到远方裂隙，随后星盘冲出、眼睑睁开并回弹。
function depth(t,dt,stageTime,intensity){
    const u=Math.max(0,stageTime);
    const enter=smooth((u-.29)/1.18);
    const overshoot=Math.sin(Math.max(0,u-1.03)*5.4)*Math.exp(-Math.max(0,u-1.03)*3.1);
    const spark=Math.exp(-((u-1.02)**2)/.087);
    const unseal=smooth((u-.70)/.65);
    const v=1-enter;
    stage.visible=u>.24;
    stage.position.z=-1150*v+375*overshoot;
    stage.rotation.z=-.42*v;
    stage.scale.multiplyScalar(.1+.90*enter);
    opened.value*=unseal;
    trails.visible=u>.23&&u<1.76;
    trails.scale.setScalar(.14+2.73*Math.pow(smooth((u-.21)/1.55),2.6));
    trails.position.z=-660+1050*enter;
    dawn.material.opacity=2.2*spark;
    dawn.scale.x=1200+spark*1690;
    dawn.scale.y=55+spark*310;
    finishMat.uniforms.burst.value=spark*2.3;
    camera.position.set(60*pose.ax,43*pose.ay,1600);
    camera.lookAt(0,0,0);
    background.position.x=-38*pose.ax;
    background.position.y=-28*pose.ay;
    for(const m of moons){
        m.body.visible=shapeWeights.x>.001;
        m.body.scale.setScalar(shapeWeights.x);
        m.body.position.x=m.x-47*pose.ax;
        m.body.position.y=m.y-32*pose.ay;
        m.sphere.rotation.y=.39+.011*t;
    }
    vault.visible=rubble.visible=shapeWeights.x>.001;
    vault.scale.setScalar(shapeWeights.x);
    vault.rotation.z=-.16+.081*Math.sin(t*.22);
    vault.rotation.x=.12*Math.cos(t*.39)-pose.ay*.21;
    vault.rotation.y=pose.ax*.27;
    for(const q of crowns){
        q.altar.visible=shapeWeights.x>.001;
        q.altar.scale.setScalar(shapeWeights.x);
        q.altar.position.y=q.sign*(4+13*intensity+3*Math.cos(t*.81)+v*71);
        q.altar.rotation.y=-.07*pose.ax;
    }
    for(const f of fins){
        f.bundle.visible=shapeWeights.x>.001;
        f.bundle.scale.set(f.side*(.92+.18*intensity),f.up*(1+.28*intensity),1).multiplyScalar(shapeWeights.x);
        f.bundle.rotation.z=f.side*f.up*(.11+.035*Math.sin(.75*t)+.18*intensity);
        f.bundle.rotation.y=f.side*(.17+.12*Math.cos(.51*t)-.42*intensity);
    }
    for(let j=0;rubble.visible&&j<pebbles.length;j++){
        const o=pebbles[j],z=o.z+82*Math.cos(t*.23+o.turn);
        const k=1-.21*v+.21*spark;
        helper.position.set(o.x*k+Math.sin(t*.23+o.turn)*20+pose.ax*(z*.26),o.y*k+Math.cos(t*.31+o.turn)*15+pose.ay*(z*.23),z);
        helper.scale.set(o.size,o.size*.6,o.size*.72).multiplyScalar(shapeWeights.x);
        helper.rotation.set(o.turn+t*.07,o.turn*.4+t*.13,o.turn-t*.093);
        helper.updateMatrix();
        bodies.setMatrixAt(j,helper.matrix);
    }
    if(rubble.visible)bodies.instanceMatrix.needsUpdate=true;
}
// 保留前四个主题的编号。两组权重共同控制光源、材质与屏幕光效。
function selectTheme(id,persist=false){
    if(!Number.isInteger(id)||id<0||id>7)return;
    theme=id;
    targetShade.set(0,0,0,0);
    targetTones.set(0,0,0,0);
    (id<4?targetShade:targetTones).setComponent(id%4,1);
    if(!ready||still||halted||hidden){shade.copy(targetShade);tones.copy(targetTones);}
    document.documentElement.dataset.theme=String(id);
    if(!embedded&&persist)try{localStorage.setItem("star-theme",String(theme));}catch(e){console.warn("无法保存当前配色");}
    for(const b of document.querySelectorAll("[data-mode]"))b.setAttribute("aria-pressed",String(Number(b.dataset.mode)===id));
    if(ready&&halted)paint(lastStamp);
    request();
}
// 切换模型时保留眼球的世界坐标和蓄力状态，静态预览及暂停画面直接显示目标。
function selectForm(id,persist=false){
    if(!Number.isInteger(id)||id<0||id>4)return;
    form=id;
    targetShape.set(0,0,0,0);
    if(id<4)targetShape.setComponent(id,1);
    if(!ready||still||halted||hidden)shapeWeights.copy(targetShape);
    if(!embedded&&persist)try{localStorage.setItem("star-form",String(form));}catch(e){console.warn("无法保存当前形态");}
    for(const b of document.querySelectorAll("[data-form]"))b.setAttribute("aria-pressed",String(Number(b.dataset.form)===id));
    if(ready&&halted)paint(lastStamp);
    request();
}
// 分两次绘制完整场景及颜色，避免重建网格或切换时白屏。
function composite(){
    renderer.setRenderTarget(surface);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    renderer.render(outputScene,screenCam);
}
// 桌面被全屏程序挡住时延后入场，确保回到桌面时仍能看到完整动效。
function replay(){
    if(hidden||halted){launchRequested=true;return;}
    launchRequested=false;
    arrival=performance.now()/1000;
    pose.next=arrival+4.5;
    chargeStart=null;
    input.down=false;
    blastAt=flashAt=cancelAt=-12;
    input.lastMove=arrival;
    request();
}

// 按物理像素绘制，在非宽屏上保留瞳孔与主要轨道。
function resize(){
    const aspect=innerWidth/innerHeight;
    camera.aspect=aspect;
    camera.fov=2*Math.atan(Math.max(540,660/aspect)/1600)*180/PI;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(still?1:Math.min(devicePixelRatio||1,1920/innerWidth,1080/innerHeight)*(reducedQuality?.9:1));
    renderer.setSize(innerWidth,innerHeight,false);
    const size=renderer.getDrawingBufferSize(new T.Vector2());
    candy.material.uniforms.height.value=size.y;
    surface.setSize(size.x,size.y);
    finishMat.uniforms.pixel.value.set(1/size.x,1/size.y);
    background.scale.setScalar(Math.max(1,aspect/1.78,1.23/aspect)*1.09);
}

// 双层雕刻翼片以眼角为轴。截面向中心折起，边缘镶嵌窄导光带。
const wings=[];
const plumes=[alloy({WING:0}),alloy({WING:1}),alloy({WING:2}),alloy({WING:3})];
// 每排翼片各自传光，几何体仅创建一次。
function feather(index,side,above){
    const root=group(frame,-38-index*5);
    root.position.x=side*302;
    root.scale.set(side,above,1);
    const parts=[],paths=[];
    const len=476-index*30, wide=47-index*2;
    const curve=[];
    for(let i=0;i<=48;i++){
        const t=i/48;
        const h=60*Math.sin(PI*t)*(.7+t)+t*t*94;
        curve.push(new V(t*len,h,-t*83+Math.sin(t*PI)*31));
    }
    for(let j=0;j<5;j++){
        const geo=new T.BufferGeometry(),p=[],uv=[],idx=[];
        for(let i=0;i<curve.length;i++){
            const t=i/48, w=wide*Math.pow(Math.sin(PI*t),.76);
            for(const k of [j,j+1]){
                const a=[-1,-.94,-.5,.3,.92,1][k];
                const b=[0,.09,.27,.63,.1,0][k];
                const c=curve[i];
                p.push(c.x-a*w*.38,c.y+a*w,c.z+b*w);
                uv.push(t,k/5);
            }
            if(i){const n=i*2;idx.push(n-2,n-1,n,n,n-1,n+1);}
        }
        geo.setIndex(idx);
        geo.setAttribute('position',new T.Float32BufferAttribute(p,3));
        geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
        geo.computeVertexNormals();
        parts.push(dye(geo,[garnet,[.148,.032,.036],[.36,.027,.015],[.67,.065,.052],pearl][j]));
    }
    for(const a of [-.83,.3,.81]){
        const points=[];
        for(let i=0;i<curve.length;i++){
            const t=i/48,w=wide*Math.pow(Math.sin(PI*t),.76);
            const c=curve[i];
            points.push(new V(c.x-a*w*.38,c.y+a*w,c.z+(a===.3?.65:.21)*w));
        }
        paths.push(dye(new T.TubeGeometry(new T.CatmullRomCurve3(points),48,a===.3?1.72:.68,5),a===.3?scarlet:garnet));
    }
    assemble(root,parts,plumes[index]);
    assemble(root,paths,shine);
    const tip=curve[48];
    const tipStar=flare(root,tip.x,tip.y,tip.z+6,76,76,0xff290b,.83,1);
    const tipBloom=flare(root,tip.x,tip.y,tip.z+9,233,231,0xff420c,0);
    wings.push({root,index,above,side,tipStar,tipBloom});
}
for(const side of [-1,1])for(const above of [-1,1])for(let j=0;j<4;j++)feather(j,side,above);
// 倾斜轨道的前后半圈经深度测试自然交错，淡化靠近瞳孔的路径。
const orbits=[];
for(const sign of [-1,1]){
    const root=group(stage,-88);
    const axis=group(root);
    const pathParts=[],glints=[];
    const r=sign===1?574:542;
    for(const [a,b] of [[-.31,1.04],[.87,1.16],[2.36,1.58],[4.09,1.83]]){
        pathParts.push(ring(r,2.4,0,garnet,a,b,72),ring(r+9,.93,0,pearl,a,b,72));
        glints.push(ring(r-5,.8,0,scarlet,a,b,72));
    }
    scaleMarks(pathParts,r+8,0,186,13,5,1,garnet);
    for(let i=0;i<8;i++){
        const angle=(i+.2)*TAU/8, x=Math.cos(angle)*r,y=Math.sin(angle)*r;
        jewel(pathParts,x,y,0,10,27,12,angle-PI/2);
        flare(axis,x,y,20,142,142,0xff0902,.64);
        flare(axis,x,y,26,82,82,0xffcf9a,.91,1);
    }
    assemble(axis,pathParts);
    assemble(axis,glints,shine);
    orbits.push({root,axis,sign});
}
// 两种彩窗形态共用悬晶和眼框。分层的轨道有真实厚度，近端从眼前掠过，远端藏到眼后。
const armillary=group(stage,-35),thornWheel=group(frame,-156),shrine=group(frame);
const tracks=[],pendants=[];
// 用近黑的曲面封住眼角的间隙，眨眼时按眼睑的开合度压低，保留球面玻璃反光。
const backingParts=[];
for(const s of [-1,1]){
    backingParts.push(bead(116*s,0,-17,177,118,82,[.049,.008,.014],36));
}
const socket=assemble(shrine,backingParts);
armillary.scale.z=.55;
for(const [index,radius] of [635,591,698].entries()){
    const hinge=group(armillary),disc=group(hinge),bands=[],inlay=[];
    const w=index===2?.48:1;
    for(const [dr,size,color] of [[0,10,dark],[6,4.3,garnet],[-7,2.5,pearl],[9,1.8,pearl],[14,1.1,garnet]]){
        bands.push(ring(radius+dr*w,size*w,0,color,0,TAU,224));
    }
    // 双面嵌丝让远端的星轨在暗红背景上仍可辨认。
    for(const side of [-1,1]){
        inlay.push(ring(radius+7*w,1.26*w,side*4.4*w,[.58,.32,.34],0,TAU,240));
        inlay.push(ring(radius-1.5*w,1.1*w,side*10*w,[.51,.097,.089],0,TAU,240));
    }
    scaleMarks(bands,radius+6,9*w,168,14*w,6*w,1.9*w,pearl);
    for(let i=0;i<12;i++){
        const a=i*TAU/12;
        const x=Math.cos(a)*radius,y=Math.sin(a)*radius;
        bands.push(bead(x,y,3,14*w,14*w,14*w,garnet));
        jewel(bands,x,y,16*w,7*w,18*w,7*w,a);
        if(i%3===0)flare(disc,x,y,32,115,115,0xffc1af,.83,1);
    }
    assemble(disc,bands);
    assemble(disc,inlay,shine);
    tracks.push({index,hinge,disc});
}
// 两层交错的棘刺由外圈传动，各个尖端与内环相接，蓄能时整体向外打开。
const thorns=[],needles=[],outerCrown=group(thornWheel);
thorns.push(ring(279,37,-27,[.102,.032,.046]),ring(253,3,2,garnet),ring(267,2.4,7,pearl),ring(298,2,7,garnet));
scaleMarks(thorns,298,15,144,20,6,2.3,garnet);
for(const [r,w,z,col] of [[320,13,0,dark],[310,4,7,garnet],[327,3,7,pearl],[341,9,2,dark],[351,3,2,garnet],[368,2,0,pearl],[392,1,0,garnet]]){
    thorns.push(ring(r,w,z,col));
}
scaleMarks(thorns,367,4,192,21,9,2,garnet);
for(let i=0;i<48;i++){
    const a=i*TAU/48;
    const large=i%4===0;
    const len=large?143:i%2===0?98:55;
    const width=large?31:i%2===0?19:12;
    const spear=new T.OctahedronGeometry(1).scale(width,len*.62,19).translate(0,344+len*.34,2).rotateZ(a);
    needles.push(dye(spear,[.19,.07,.089]));
    // 双边刃线各自反光，在斜视下也能保持尖刺轮廓。
    for(const side of [-1,1]){
        const vertices=[new V(0,328,12),new V(side*width,344+len*.34,4),new V(0,344+len*.96,4)];
        const edge=new T.TubeGeometry(new T.CatmullRomCurve3(vertices),12,large?2.7:1.7,5).rotateZ(a);
        needles.push(dye(edge,side>0?pearl:garnet));
    }
    if(i%2===0)jewel(needles,-Math.sin(a)*363,Math.cos(a)*363,21,large?13:7,len*.25,9,a);
    if(large)flare(outerCrown,-Math.sin(a)*385,Math.cos(a)*385,42,112,112,0xff1532,.85,1);
}
assemble(thornWheel,thorns);
assemble(outerCrown,needles);
// 眼眶顶端的红宝石和交织细拱，与两侧的悬浮双锥形成纵深参照。
const setting=[];
// 切面按真实法线折出不同亮度，晶体内部保留红色透光，不随背面转到纯黑。
const crystalMaterial=new T.ShaderMaterial({
    uniforms:{time,awake:wake,light},
    vertexShader:`
        varying vec3 facet,position0,view;
        // 局部坐标生成腰线，视空间法线决定哪一面接到高光。
        void main(){
            vec4 p=modelViewMatrix*vec4(position,1.);
            facet=normalize(normalMatrix*normal);
            position0=position;
            view=-p.xyz;
            gl_Position=projectionMatrix*p;
        }`,
    fragmentShader:`
        varying vec3 facet,position0,view;
        uniform float time,awake,light;
        // 棱边透光和内部反射随晶体旋转变化，保持腰线的高亮。
        void main(){
            vec3 n=normalize(facet),v=normalize(view);
            float y=abs(position0.y)/96.;
            float rim=pow(1.-clamp(dot(n,v),0.,1.),2.);
            float shine=pow(max(0.,dot(reflect(-v,n),normalize(vec3(.6,.14,.8)))),12.);
            float waist=exp(-abs(y-.103)*107.)+.63*exp(-y*81.);
            float facetLight=.53+.39*dot(n,normalize(vec3(-.53,.7,.29)));
            float refraction=.06*sin(25.*n.x+8.*y+time*.55)+.145*pow(abs(sin(y*7.+n.x*3.)),6.);
            vec3 ruby=vec3(1.,.045,.067)*(facetLight+refraction+.21*awake);
            ruby+=vec3(1.,.57,.57)*(.46*rim+.45*waist+.28*pow(y,4.)+.84*shine+.4*light);
            gl_FragColor=vec4(ruby,1.);
        }`
});
const shard=new T.LatheGeometry([new T.Vector2(0,-96),new T.Vector2(30,-10),new T.Vector2(34,0),
    new T.Vector2(30,10),new T.Vector2(0,96)],7).toNonIndexed();
shard.computeVertexNormals();
for(const side of [-1,1]){
    jewel(setting,0,side*223,253,34,53,21);
    for(const dir of [-1,1]){
        for(let j=0;j<3;j++){
            const arc=[new V(0,side*(231+12*j),228),new V(dir*(58+j*14),side*(233-j*9),226),
                new V(dir*(157+j*8),side*(161+j*7),210),new V(dir*264,side*66,152)];
            setting.push(dye(new T.TubeGeometry(new T.CatmullRomCurve3(arc),40,j===1?5:2,6),j===1?garnet:pearl));
        }
    }
    flare(shrine,0,side*228,281,138,155,0xff260d,.81);
    for(let j=0;j<3;j++){
        const crystal=group(shrine),cut=group(crystal),collar=group(crystal),facets=[],filigree=[];
        cut.add(new T.Mesh(shard,crystalMaterial));
        for(let k=0;k<7;k++){
            const points=[new V(0,-96,0),new V(0,-10,30),new V(0,0,34),new V(0,10,30),new V(0,96,0)];
            const rail=new T.TubeGeometry(new T.CatmullRomCurve3(points),36,.84,4);
            facets.push(dye(rail.rotateY(k*TAU/7),[.92,.63,.61]));
        }
        for(const [r,width,col] of [[44,2,garnet],[56,1.35,pearl],[83,1.15,garnet]]){
            filigree.push(ring(r,width,0,col));
        }
        for(let i=0;i<10;i++){
            filigree.push(bead(56*Math.sin(i*TAU/10),56*Math.cos(i*TAU/10),0,3.5,3.5,3.5,pearl));
        }
        assemble(cut,facets,shine);
        assemble(collar,filigree);
        const glint=flare(crystal,0,0,45,178,173,0xff3926,.69,1);
        pendants.push({side,j,crystal,cut,collar,glint});
    }
}
assemble(shrine,setting);
// 用六枚分层的折面水晶围出一个镂空的星门。每个棱面独立受光，蓄能时沿径向分开。
const prism=group(frame,-95),facetsByLayer=[];
const glassSurface=new T.ShaderMaterial({
    uniforms:{time,awake:wake,light,voltage},
    side:T.DoubleSide,
    vertexShader:`
        varying vec3 normal0,local,eye;
        // 本地坐标决定晶体内部的切面与反光位置，视角决定菲涅耳亮度。
        void main(){
            vec4 mv=modelViewMatrix*vec4(position,1.);
            eye=-mv.xyz;
            local=position;
            normal0=normalMatrix*normal;
            gl_Position=projectionMatrix*mv;
        }`,
    fragmentShader:`
        varying vec3 normal0,local,eye;
        uniform float time,awake,light;
        uniform vec4 voltage;
        // 晶体内的光带由中心向外传播，靠近外缘时只留下细亮线。
        void main(){
            vec3 n=normalize(normal0),e=normalize(eye);
            float edge=pow(1.-min(1.,abs(dot(n,e))),2.);
            vec3 r=reflect(-e,n);
            float az=atan(local.x,local.y);
            float glint=pow(.5+.5*cos(12.*r.x+4.*r.y+time*.54),10.);
            float stripe=pow(.5+.5*cos(local.x*.064+local.y*.033+5.*r.z+.63*time),6.);
            float reveal=pow(.5+.5*cos(az*13.+time*1.7+voltage.x*5.),7.)*voltage.y;
            float lumen=.205+.38*max(dot(n,normalize(vec3(-.44,.81,.25))),0.)+.29*edge+.38*glint+.125*stripe;
            vec3 stone=vec3(.94,.063,.051)*lumen+vec3(.94,.66,.5)*(.23*glint+.22*edge+.13*stripe);
            stone+=vec3(.65,.24,.081)*(reveal+.46*awake+.52*light);
            gl_FragColor=vec4(stone,1.);
        }`
});
for(let layer=0;layer<2;layer++){
    const band=group(prism,layer===0?-61:9),frames=[],gems=[],outline=[],triangles=[];
    for(let j=0;j<6;j++){
        const angle=j*TAU/6+(layer===0?PI/6:0);
        const wide=layer===0?206:174;
        const local=[[-wide,314,6],[-wide*.55,394,16],[0,layer===0?506:459,22],
            [wide*.55,394,16],[wide,314,6],[0,layer===0?323:300,26],[0,393,78]];
        const p=local.map(([x,y,z])=>new V(x,y,z).applyAxisAngle(new V(0,0,1),angle));
        for(let i=0;i<6;i++){
            const a=p[i],b=p[(i+1)%6],ridge=p[6];
            const mid=a.clone().lerp(b,.43).add(new V(0,0,4.2));
            triangles.push(...a.toArray(),...mid.toArray(),...ridge.toArray(),...mid.toArray(),...b.toArray(),...ridge.toArray());
            frames.push(dye(new T.TubeGeometry(new T.LineCurve3(a,b),1,i<4?3.4:2.1,6),pearl));
            outline.push(dye(new T.TubeGeometry(new T.LineCurve3(a,ridge),1,.91,4),i%2?[.85,.22,.15]:[.88,.64,.58]));
        }
        const v=p[2];
        jewel(gems,v.x,v.y,v.z+8,13,30,8,angle);
        flare(band,v.x,v.y,58,148,153,0xffdbcc,.75,1);
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.Float32BufferAttribute(triangles,3));
    geo.computeVertexNormals();
    band.add(new T.Mesh(geo,glassSurface));
    for(const r of [268,282,303,416,429])frames.push(ring(r,r===282?5.5:1.35,-6,r===282?garnet:pearl));
    scaleMarks(frames,297,6,144,14,6,1.6,garnet);
    assemble(band,frames.concat(gems));assemble(band,outline,shine);
    facetsByLayer.push(band);
}
// 弧形金丝和悬空水晶展开到左右两侧，保留星盘中央的负空间。
const flanks=[];
for(const side of [-1,1]){
    const wing=group(prism,92),frameParts=[],sparks0=[];
    for(let k=0;k<3;k++)for(const sign of [-1,1]){
        const path=[new V(329,0,39),new V(437,sign*(45+k*36),53),new V(530,sign*(62+47*k),45),
            new V(671,sign*(43+35*k),-43),new V(755,0,-85)];
        const arc=new T.CatmullRomCurve3(path);
        frameParts.push(dye(new T.TubeGeometry(arc,46,k===0?2.65:1.12,6),pearl));
        for(let j=0;j<7;j++){
            const v=arc.getPoint(.14+j*.107);
            sparks0.push(bead(v.x,v.y,v.z+2,2.2,2.2,2.2,k===1?pearl:scarlet,7));
        }
        const end=arc.getPoint(.39+.05*k);
        if(k!==1)jewel(frameParts,end.x,end.y,end.z+5,7,22,7,.24*sign);
    }
    for(let i=0;i<3;i++){
        const x=556+100*i,z=84-65*i;
        const stone=new T.Mesh(shard,crystalMaterial);
        stone.position.set(x,0,z);
        stone.scale.setScalar(i===0?.94:i===1?.52:.31);
        stone.rotation.z=PI*.5;
        wing.add(stone);
        flare(wing,x,0,z+39,160,160,0xff3714,.73,1);
    }
    assemble(wing,frameParts);assemble(wing,sparks0,shine);
    flanks.push({side,wing});
}
// 奶桃粉专属的桃心、四芒星与淡光小珍珠共用一个点云批次。
const confetti=new T.BufferGeometry(),hearts=[],patterns=[];
for(let i=0;i<104;i++){
    const a=(i*2.39996323)%TAU;
    const distance=386+450*(.5+.5*Math.sin(i*19.511));
    hearts.push(1.17*distance*Math.cos(a),.815*distance*Math.sin(a),-218+Math.cos(i*7.81)*314);
    patterns.push((i%17)/17,(i%3),i%5===0?1.18:.51+.31*Math.sin(i*2.4));
}
confetti.setAttribute("position",new T.Float32BufferAttribute(hearts,3));
confetti.setAttribute("pattern",new T.Float32BufferAttribute(patterns,3));
const candy=new T.Points(confetti,new T.ShaderMaterial({
    uniforms:{time,tones:{value:tones},height:{value:540},awake:wake},
    transparent:true,depthWrite:false,
    blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
    vertexShader:`
        attribute vec3 pattern;
        varying float kind,alpha;
        uniform vec4 tones;
        uniform float time,height,awake;
        // 每粒装饰按自身深度缩放，随蓄力向眼心靠近。
        void main(){
            vec3 p=position;
            float a=time*.33+pattern.x*31.;
            p.xy*=1.-.21*awake;
            p.xy+=vec2(9.*sin(a),25.*cos(a));
            vec4 v=modelViewMatrix*vec4(p,1.);
            gl_Position=projectionMatrix*v;
            gl_PointSize=max(2.,(14.+28.*pattern.z)*height/max(300.,-v.z));
            kind=pattern.y;
            alpha=tones.y*(.51+.25*sin(a*4.));
        }`,
    fragmentShader:`
        varying float kind,alpha;
        // 桃心、星芒与柔和的珠光点采用解析轮廓，缩放时保持柔边。
        void main(){
            vec2 q=gl_PointCoord*2.-1.;
            float f;
            if(kind<.5){
                q.y+=.32*sqrt(abs(q.x))-.12;
                f=1.-smoothstep(.61,.79,length(q*vec2(1.,1.18)));
            }else if(kind<1.5){
                f=1.-smoothstep(.75,1.,sqrt(abs(q.x))+sqrt(abs(q.y)));
            }else{
                f=exp(-dot(q,q)*4.);
            }
            gl_FragColor=vec4(1.,.924,.825,f*alpha);
        }`
}));
stage.add(candy);
const lastTones=new T.Vector4(-1,0,0,0);
// 灯光和星尘在主题过渡时同步变色。稳定后跳过全部材质更新。
function relight(){
    if(lastTones.equals(tones))return;
    lastTones.copy(tones);
    const {x:b,y:p,z:w,w:g}=tones,k=Math.max(0,1-b-p-w-g);
    for(const {m,original,glint} of lamps){
        const r=original.r;
        m.color.setRGB(original.r*k+r*(.004*b+.99*p+.69*w+.008*g),
            original.g*k+r*(.21*b+.26*p+.83*w+.53*g),
            original.b*k+r*(.88*b+.38*p+.99*w+.38*g));
        if(glint)m.color.setRGB(k*original.r+b+p+w+g,k*original.g+.72*b+.72*p+.93*w+.83*g,k*original.b+.36*b+.69*p+.98*w+.48*g);
    }
    const color=dots.attributes.color;
    for(let i=0;i<color.count;i++){
        const luminance=tints[3*i];
        color.setXYZ(i,luminance*(k+.25*b+.92*p+.81*w+.12*g),tints[3*i+1]*k+luminance*(.62*b+.63*p+.89*w+.92*g),tints[3*i+2]*k+luminance*(b+.61*p+w+.6*g));
    }
    color.needsUpdate=true;
    candy.visible=p>.001;
}
// 只更新可见模型。保持轨道的前后落差，使眼球和星轨在光爆时仍然有遮挡关系。
function arrangeForms(t,energy,lock,boom){
    const globe=shapeWeights.y,barbs=shapeWeights.z,glass=globe+barbs;
    prism.visible=shapeWeights.w>.001;
    if(prism.visible){
        prism.scale.setScalar(shapeWeights.w*(1+.042*boom));
        for(const [i,band] of facetsByLayer.entries()){
            const dir=i===0?1:-1;
            band.rotation.set(.12*pose.ay,.11*pose.ax,dir*(.086*t+.56*energy+.22*boom));
            band.scale.setScalar(1+.056*energy-.117*lock+(i===0?.16:.06)*boom);
            band.position.z=(i===0?-61:9)+dir*energy*55;
        }
        for(const {side,wing} of flanks){
            wing.scale.set(side,1+.22*energy,1);
            wing.rotation.y=side*(.11*Math.sin(.7*t)+.16*energy);
            wing.position.x=side*(32*energy+64*boom);
        }
    }
    armillary.visible=globe>.001;
    thornWheel.visible=barbs>.001;
    shrine.visible=glass>.001;
    if(armillary.visible){
        armillary.scale.set(globe,globe,.55*globe).multiplyScalar(1+.064*boom);
        for(const {index:i,hinge,disc} of tracks){
            const dir=i===0?-1:1;
            hinge.rotation.order="ZXY";
            hinge.rotation.z=(i===2?.11:dir*.49)+.12*Math.sin(t*.29+i*2.1)+pose.ax*.1+dir*.13*energy;
            hinge.rotation.x=dir*((i===2?1.13:1.04)+.072*Math.cos(.36*t+i)+.19*lock);
            hinge.rotation.y=pose.ay*.11;
            disc.rotation.z=dir*(t*.13+.82*energy);
        }
    }
    if(thornWheel.visible){
        thornWheel.scale.setScalar(barbs*(1+.071*energy+.18*boom));
        thornWheel.rotation.z=-t*.084-.32*energy;
        outerCrown.rotation.z=t*.147+.58*energy;
        outerCrown.scale.setScalar(1+.056*energy-.073*lock);
        outerCrown.position.z=74*energy;
    }
    if(shrine.visible){
        shrine.scale.setScalar(glass);
        socket.scale.y=Math.max(.01,opened.value);
        for(const {side,j,crystal,cut,collar,glint} of pendants){
            const offset=side*1.3+j*2.1+t*.61;
            const scale=(j===0?1:j===1?.57:.34)*(1+.21*energy);
            const x=j===0?607:j===1?553:425;
            const y=j===0?-95:j===1?266:-324;
            crystal.position.set(side*(x+29*Math.sin(offset)+energy*57),side*y+26*Math.cos(offset),
                (j===0?99:-57)+Math.sin(offset)*107+71*boom);
            crystal.scale.setScalar(scale);
            cut.rotation.y=side*(t*.38+energy*1.57);
            collar.rotation.set(1.25+.095*Math.sin(offset),.18*Math.cos(offset),offset);
            glint.material.opacity=.58+.21*Math.sin(offset*3)+1.1*energy;
        }
    }
}
// 前景浮尘与后景星云存在不同的视差，缓慢漂浮时不抢眼。
const dots=new T.BufferGeometry(),positions=[],tints=[];
for(let i=0;i<880;i++){
    const a=rnd()*TAU,r=280+Math.pow(rnd(),.78)*965;
    positions.push(Math.cos(a)*r,Math.sin(a)*r*.77,(rnd()-.75)*840);
    tints.push(.5+rnd()*.5,rnd()*.23,.016+rnd()*.091);
}
dots.setAttribute("position",new T.Float32BufferAttribute(positions,3));
dots.setAttribute("color",new T.Float32BufferAttribute(tints,3));
const sparks=new T.Points(dots,new T.PointsMaterial({map:spots[0],size:31,vertexColors:true,...additive,transparent:true,depthWrite:false}));
stage.add(sparks);
// 用一批条带同时绘制三维流星。速度和曲率随深度变化，释放时沿惯性飞向镜头。
const particleData=new T.BufferGeometry();
{
    const p=[],indices=[],seeds=[],sides=[];
    const segments=12;
    for(let i=0;i<472;i++){
        const start=p.length/3;
        const seed=[rnd(),rnd(),rnd(),rnd()];
        for(let j=0;j<=segments;j++){
            for(const side of [-1,1]){
                p.push(0,0,0);
                seeds.push(...seed);
                sides.push(j/segments,side);
            }
            if(j>0){
                const k=start+j*2;
                indices.push(k-2,k-1,k,k,k-1,k+1);
            }
        }
    }
    particleData.setAttribute("position",new T.Float32BufferAttribute(p,3));
    particleData.setAttribute("seed",new T.Float32BufferAttribute(seeds,4));
    particleData.setAttribute("edge",new T.Float32BufferAttribute(sides,2));
    particleData.setIndex(indices);
}
const cometMaterial=new T.ShaderMaterial({
    uniforms:{phase,surge,heading:gaze,tones:{value:tones}},
    transparent:true,depthWrite:false,...additive,side:T.DoubleSide,
    vertexShader:`
    attribute vec4 seed;
    attribute vec2 edge;
    uniform vec4 phase,surge;
    uniform vec2 heading;
    varying float alpha,offset,ember;
    // 同一批顶点先沿螺旋落向瞳孔，松手后按各自的速度向镜头飞出。
    void main(){
        float angle=seed.x*6.2831853;
        float t=phase.w,f=phase.x;
        float trail=edge.x;
        float u=fract(seed.y+t*(.42+seed.z*.64)+.082*f);
        float span=(.025+.124*pow(seed.w,3.))*(.57+f);
        float s=clamp(1.-u+trail*span,0.,1.);
        float radius=34.+s*(650.+480.*seed.z);
        float z=272.+seed.w*232.-s*(470.+404.*seed.z);
        float spin=angle+1.9*log(1.+s*5.)+.45*t+seed.w*.32;
        float opacity=smoothstep(.0,.12,u)*smoothstep(.0,.12,1.-u)*f*(1.-.96*phase.y);
        float width=.5+1.6*seed.z*seed.z;
        if(phase.z>0.){
            float age=phase.z;
            s=max(0.,age*(.61+seed.w*2.1)-trail*(.018+seed.z*.28));
            radius=16.+s*(380.+seed.z*520.);
            spin=angle+.3*s+.21*seed.y;
            z=258.+s*(150.+336.*seed.z);
            opacity=surge.z*(.41+.59*seed.w)*smoothstep(.01,.13,s);
            width*=1.65;
        }
        vec2 dir=vec2(cos(spin),sin(spin));
        vec2 tangent=vec2(-dir.y,dir.x);
        vec2 p=dir*radius+tangent*edge.y*width*(1.-trail*.85);
        p+=heading*180.*(1.-smoothstep(55.,335.,radius));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,z,1.);
        alpha=opacity*(1.-trail)*(.46+.72*seed.z);
        offset=edge.y;
        ember=seed.z;
    }`,
    fragmentShader:`
    varying float alpha,offset,ember;
    uniform vec4 tones;
    // 让尾迹从白热的中心逐渐过渡到透明边缘。
    void main(){
        vec3 base=vec3(1.,.058,.008)*(1.-dot(tones,vec4(1.)))+vec3(.02,.6,1.)*tones.x+vec3(1.,.43,.65)*tones.y+vec3(.67,.85,1.)*tones.z+vec3(.032,.86,.62)*tones.w;
        vec3 color=mix(base,vec3(1.,.87,.69),pow(ember,3.));
        gl_FragColor=vec4(color,alpha*(1.-abs(offset)*.87));
    }`
});
const comets=new T.Mesh(particleData,cometMaterial);
comets.frustumCulled=false;
frame.add(comets);
const energyGems=[];
for(const s of [-1,1]){
    const halo=flare(frame,s*283,0,169,360,350,0xff2804,0);
    const star=flare(frame,s*283,0,171,470,332,0xffd18a,0,1);
    energyGems.push({halo,star});
}
// 充能按实际时间推进。蓄满后锁住日食状态，释放独立计时，取消不产生冲击波。
function choreography(stamp,charge,elapsed){
    const active=chargeStart!==null;
    const released=!active&&elapsed>=0&&elapsed<2.3;
    const rising=smooth(charge/2.72);
    const cancelFade=1-smooth((stamp-cancelAt)/.29);
    // 松开后的前几帧仍保留向心力，让暗场平滑过渡到白热的爆发峰值。
    const pull=active?smooth(charge/.47)*(.38+.62*rising):released?1-smooth(elapsed/.092):cancelFade*cancelPower;
    const lock=active?smooth((charge-2.45)/.55):released?1-smooth(elapsed/.15):cancelFade*cancelLock;
    const boom=released?smooth(elapsed/.102)*Math.exp(-Math.max(0,elapsed-.105)*4.56):0;
    const recoil=released?1-smooth((elapsed-.28)/1.04):0;
    const flareback=released?Math.sin(elapsed*12)*Math.exp(-3.75*elapsed):0;
    const surgeTime=released?Math.max(.001,elapsed):0;
    // 取消或释放时沿用最后一帧的相位，避免切换到程序运行时间导致虹膜跳转。
    const winding=active?charge*.74+Math.min(charge,3)**2*.17:phase.value.w;
    const flash=active?Math.exp(-(((charge-2.51)/.212)**2)):0;
    phase.value.set(pull,lock,surgeTime,winding);
    surge.value.set(boom,flareback,recoil,flash);
    voltage.value.set(active?Math.min(charge,3):0,pull*(1-lock),surgeTime,recoil);
    comets.visible=pull>.001||recoil>.001;
    const energy=active?rising:released?1-smooth(elapsed/1.98):pull;
    for(const {star,halo} of energyGems){
        const pulse=Math.pow(.5+.5*Math.cos(12.566*(charge-.38)),4);
        const glow=pull*(.45+1.12*pulse)*(1-lock)+boom*1.76;
        star.material.opacity=glow*1.43;
        halo.material.opacity=glow;
    }
    return {pull,lock,boom,flareback,energy,flash,released};
}
// 短按和拖离都会平滑退回原状。暂停时丢弃所有临时状态，不在恢复后补放动画。
function interruptCharge(stamp){
    cancelPower=phase.value.x;
    cancelLock=phase.value.y;
    cancelAt=stamp;
    chargeStart=null;
}
const whisper=document.getElementById("whisper"),dial=document.getElementById("dial");
const aim=new V();
let chargeStart=null,firstFrame=-1,lastStamp=-1,showClock=false,nextClock=0;
let flashAt=-12,blastAt=-12,scheduled=false,cancelAt=-12,cancelPower=0,cancelLock=0;
// 测试命中投影后的瞳孔而非固定的屏幕坐标，允许少量手部抖动。
function hitPupil(x,y,margin){
    const factor=innerHeight/1080*Math.min(1,innerWidth/innerHeight*1080/1320);
    const xx=(aim.x+1)*innerWidth*.5, yy=(1-aim.y)*innerHeight*.5;
    return Math.hypot(x-xx,y-yy)<margin*factor;
}
// 以实际按下时间计时，切走、拖走和暂停时取消，避免错过抬键后误触。
function pointer(x,y,down,valid=true){
    const stamp=performance.now()/1000;
    const k=Math.max(1080/innerHeight,1320/innerWidth);
    const px=(x-innerWidth/2)*k,py=(innerHeight/2-y)*k;
    if(Math.hypot(px-input.x,py-input.y)>1){
        input.lastMove=stamp;
    }
    input.x=px;input.y=py;
    if(halted||hidden||!valid||(!still&&stamp-arrival<1.22)){
        if(chargeStart!==null)interruptCharge(stamp);
    }
    else if(down&&!input.down&&hitPupil(x,y,67)){
        chargeStart=stamp;
        blastAt=cancelAt=-12;
        input.lastMove=stamp;
    }else if(chargeStart!==null){
        if(!hitPupil(x,y,109))interruptCharge(stamp);
        else if(!down){
            if(stamp-chargeStart>=3){
                blastAt=stamp;
                pose.next=stamp+3.4;
                chargeStart=null;
            }else{
                flashAt=stamp;
                interruptCharge(stamp);
            }
        }
    }
    input.down=down;
    request();
}
// 从本地时间更新时钟，默认保留干净构图，可在托盘切换。
function clockText(){
    const d=new Date();
    document.getElementById("hour").textContent=String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");
    document.getElementById("date").textContent=(d.getMonth()+1)+"月"+d.getDate()+"日  周"+"日一二三四五六"[d.getDay()];
    nextClock=Math.floor(Date.now()/60000)*60000+60000;
}
// 在同一时基内合成眼球、框架、轨道和展开动画，防止低帧率下速度随之减慢。
function paint(stamp){
    if(firstFrame<0){firstFrame=stamp;input.lastMove=stamp;pose.next=stamp+4.35;}
    const dt=Math.max(0,Math.min(.09,stamp-lastStamp));
    lastStamp=stamp;
    // 权重之和恒为一。到达目标后精确归零，隐藏整组已收起的几何体。
    const fade=1-Math.exp(-dt*10);
    shade.lerp(targetShade,fade);
    tones.lerp(targetTones,fade);
    if((theme<4?shade:tones).getComponent(theme%4)>.998){shade.copy(targetShade);tones.copy(targetTones);}
    relight();
    shapeWeights.lerp(targetShape,1-Math.exp(-dt*7.2));
    classic=Math.max(0,1-shapeWeights.x-shapeWeights.y-shapeWeights.z-shapeWeights.w);
    if((form===4?classic:shapeWeights.getComponent(form))>.998){shapeWeights.copy(targetShape);classic=form===4?1:0;}
    skyMix.value=shapeWeights.y+shapeWeights.z;

    const elapsed=stamp-blastAt;
    const charge=chargeStart===null?0:Math.max(0,stamp-chargeStart);
    const {pull,lock,boom,flareback,energy:intensity,flash,released}=choreography(stamp,charge,elapsed);
    const idle=stamp-input.lastMove;
    // 空闲后只减慢运动，不降为零，让星轨和背景保持轻微、连续的动态。
    const drift=.16+.84*(1-smooth((idle-4)/1.5));
    // 蓄满时将外圈停在当前角度，松开后再恢复转动，避免各组件同时抢夺视线。
    const pace=((stamp-arrival<3?1:drift)+intensity*1.52)*(1-.965*lock);
    now+=dt*pace;
    time.value=now;
    wake.value=intensity;
    light.value=boom+.21*flash+.19*Math.exp(-Math.max(0,stamp-flashAt)*5);
    const dist=Math.sqrt(input.x*input.x+input.y*input.y+295*295);
    const focus=1-.83*smooth(pull*1.3);
    const tgtX=input.x/dist*focus,tgtY=input.y/dist*focus;
    const speed=1-Math.exp(-dt*15);
    pose.x+=(tgtX-pose.x)*speed;
    pose.y+=(tgtY-pose.y)*speed;
    pose.ax+=(pose.x-pose.ax)*(1-Math.exp(-dt*4.7));
    pose.ay+=(pose.y-pose.ay)*(1-Math.exp(-dt*4.7));
    gaze.value.set(.52*pose.x,.43*pose.y);
    if(stamp>=pose.next&&charge===0&&elapsed>2){pose.blink=stamp;pose.next=stamp+5+3*rnd();}
    const b=stamp-pose.blink;
    const closed=pose.blink<0||b<0||b>.385?0:b<.153?smooth(b/.153):1-smooth((b-.153)/.232);
    opened.value=Math.max(.015,1-.99*closed-.124*Math.abs(pose.x)-.20*pull-.51*lock+.21*boom);
    frame.rotation.set(-pose.ay*.135,pose.ax*.185,-pose.ax*.032);
    stage.position.set(pose.ax*42,pose.ay*29+Math.sin(now*.7)*4,0);
    const anticipation=pull*.04+.096*lock;
    stage.scale.setScalar(.916+.043*drift+.013*Math.cos(now*.79)-anticipation+.18*flareback+.06*boom);
    halo.rotation.z=.062*now+.19*intensity+.29*pull;
    turntable.rotation.z=-.045*now-.56*pull;
    rear.rotation.y=-pose.ax*.12;
    rear.rotation.x=pose.ay*.16;
    rear.visible=shapeWeights.x+classic>.001;
    rear.scale.setScalar(shapeWeights.x+classic*(1.066+intensity*.064));
    for(const o of orbits){
        o.root.visible=shapeWeights.x>.001;
        o.root.scale.setScalar(shapeWeights.x);
        o.root.rotation.order="ZXY";
        o.root.rotation.z=o.sign*(.365+.09*Math.sin(now*.27))+pose.ax*.12;
        o.root.rotation.x=o.sign*(.98+.047*Math.sin(now*.41)+.14*intensity);
        o.root.rotation.y=pose.ay*.08;
        o.axis.rotation.z=o.sign*(now*.118+.99*intensity);
    }
    for(const wing of wings){
        const {index:i,root,side,above}=wing;
        const unfurl=chargeStart!==null?smooth((charge-.24-.42*i)/.85):smooth((intensity-.044*i)/.8);
        const pulse=pull*(1-lock)*Math.pow(.5+.5*Math.cos((charge-.38*i)*8.8),4);
        const sweep=released?Math.exp(-Math.abs(elapsed-.35-i*.075)*9):0;
        wing.tipStar.scale.setScalar(76+245*pulse+365*sweep);
        wing.tipStar.material.opacity=.83+pulse+sweep;
        wing.tipBloom.material.opacity=pulse+1.25*sweep;
        root.rotation.z=side*above*(-.14+.117*i+unfurl*(.09+.109*i)+Math.sin(now*.7+i*.47)*.013);
        root.rotation.y=side*(.13+.09*i+.056*Math.sin(now*.86+i)+.18*unfurl);
        root.scale.x=side*(.68+.063*i+.256*unfurl+.12*boom);
        root.scale.y=above*(.69+unfurl*.47);
        root.visible=shapeWeights.x>.001;
        root.scale.z=1;
        root.scale.multiplyScalar(shapeWeights.x);
        root.position.y=above*(13+4*i+unfurl*i*6);
    }
    arrangeForms(now,intensity,lock,boom);
    candy.rotation.z=now*.018;
    candy.position.x=-56*pose.ax;
    candy.position.y=-31*pose.ay;
    sparks.rotation.z=now*.013;
    sparks.position.x=-29*pose.ax;
    sparks.material.opacity=.65+.28*intensity;
    background.position.set(-64*pose.ax,-48*pose.ay,-1470);
    backGlow.material.opacity=(.32+.35*shapeWeights.x+intensity*.32)*(1.-.56*tones.y);
    garnetBloom.material.opacity=.21+intensity*.19;
    nova.material.opacity=.18*pull*(1-lock)+boom*.63;
    lensBloom.material.opacity=.12+.17*intensity;
    if(showClock&&Date.now()>=nextClock)clockText();
    dial.hidden=!showClock;
    const msg=chargeStart!==null?(charge>=3?"松开  ✧  释放星蚀":""):
        stamp-arrival>2.2&&stamp-arrival<6&&!still&&elapsed>2.3?"长按瞳孔 3 秒  ·  松开唤醒":"";
    if(whisper.textContent!==msg)whisper.textContent=msg;
    whisper.style.opacity=msg?"0.85":"0";
    // 静态原画直接渲染睁眼状态，开场演示使用完整的相机轨迹。
    const since=still&&!parameters.has("intro")?5:stamp-arrival;
    depth(now,dt,since,intensity);
    // 在投影前更新相机与眼球的世界坐标，避免星芒落后瞳孔一帧。
    frame.updateWorldMatrix(true,false);
    camera.updateMatrixWorld();
    aim.set(212*Math.sin(gaze.value.x)*Math.cos(gaze.value.y),212*Math.sin(gaze.value.y),212*Math.cos(gaze.value.x)*Math.cos(gaze.value.y));
    frame.localToWorld(aim).project(camera);
    opticalCenter.value.set(.5+.5*aim.x,.5+.5*aim.y);
    composite();
}
// 交互时保持高帧率与全分辨率，空闲时持续以 24 帧和稍低分辨率绘制。
function update(t){
    scheduled=false;
    if(!ready||halted||hidden||(!embedded&&document.hidden))return;
    const stamp=t/1000;
    const active=stamp-arrival<2.85||!shade.equals(targetShade)||!tones.equals(targetTones)||!shapeWeights.equals(targetShape)||chargeStart!==null||stamp-blastAt<2.3||stamp-cancelAt<.32||stamp-input.lastMove<.9||stamp-pose.blink<.42;
    // 暂时无鼠标输入且场景过渡完成后降采样，任何交互都会立即恢复原清晰度。
    const calm=stamp-arrival>=2.85&&shade.equals(targetShade)&&tones.equals(targetTones)&&shapeWeights.equals(targetShape)&&
        chargeStart===null&&stamp-blastAt>=2.3&&stamp-input.lastMove>2.4;
    if(calm!==reducedQuality){reducedQuality=calm;resize();}
    if(stamp-lastStamp>=(active?.015:.042))paint(stamp);
    request();
}
// 避免来自多个输入源的重复动画循环。
function request(){
    if(ready&&!scheduled&&!halted&&!hidden&&!still&&(embedded||!document.hidden)){
        scheduled=true;
        requestAnimationFrame(update);
    }
}
// 网页版只监听当前页面内的指针，按下后移出窗口也能正确取消。
function webPointer(e){
    pointer(e.clientX,e.clientY,!!(e.buttons&1),e.type!=="pointercancel");
}
// 暂停时清除蓄力，避免恢复后无输入就释放。
function cancel(){
    chargeStart=null;input.down=false;
    cancelAt=blastAt=flashAt=-12;
    request();
}
// 每块屏幕接收相对本屏的归一化坐标。移到屏外仍可跟随方向，但不能触发蓄力。
function hostMessage(event){
    const d=event.data;
    if(d.type==="replay")replay();
    if(d.type==="mouse")pointer(d.x*innerWidth,d.y*innerHeight,d.down,d.valid);
    if(d.type==="state"){
        halted=d.paused;hidden=d.hidden;showClock=d.clock;
        if(halted||hidden){cancel();whisper.style.opacity="0";}
        if(theme!==d.theme)selectTheme(d.theme);
        if(form!==d.form)selectForm(d.form);
        if(!hidden&&!halted&&(waitingIntro||launchRequested)){
            waitingIntro=false;
            replay();
        }
        dial.hidden=!showClock;
        if(showClock)clockText();
        request();
    }
}
// 贴图解码完毕后再通知宿主显示自己的图层。
function start(){
    if(ready)return;
    arrival=performance.now()/1000;
    if(!embedded){
        let id=0,model=0;
        try{
            id=Number(localStorage.getItem("star-theme")||0);
            model=Number(localStorage.getItem("star-form")||0);
        }catch(e){console.warn("已使用默认配色和形态");}
        if(parameters.has("theme"))id=Number(parameters.get("theme"));
        if(parameters.has("form"))model=Number(parameters.get("form"));
        selectTheme(id);
        selectForm(model);
    }
    ready=true;
    resize();
    paint(performance.now()/1000);
    if(embedded)window.chrome.webview.postMessage("ready");
    request();
}
if(embedded)window.chrome.webview.addEventListener("message",hostMessage);
else{
    const controls=document.getElementById("palette");
    controls.hidden=still;
    // 网页右上角切换配色，快捷键适用于全屏预览。
    controls.addEventListener("click",function choose(e){
        if(e.target.dataset.mode!==undefined)selectTheme(Number(e.target.dataset.mode),true);
        if(e.target.dataset.form!==undefined)selectForm(Number(e.target.dataset.form),true);
        if(e.target.id==="replay")replay();
    });
    // 键盘只在当前网页内有效，桌面端不注册全局快捷键。
    window.addEventListener("keydown",function shortcut(e){
        if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
        if(/^[1-8]$/.test(e.key))selectTheme(Number(e.key)-1,true);
        if(e.key.toLowerCase()==="m")selectForm((form+1)%5,true);
        if(e.key.toLowerCase()==="r")replay();
    });
    for(const name of ["pointermove","pointerdown","pointerup","pointercancel"])window.addEventListener(name,webPointer);
    window.addEventListener("blur",cancel);
}
window.addEventListener("resize",resize);
document.addEventListener("visibilitychange",cancel);
T.DefaultLoadingManager.onLoad=start;
if(sky.image?.complete&&fibers.image?.complete&&chapel.image?.complete&&rockMap.image?.complete&&ocean.image?.complete)start();
