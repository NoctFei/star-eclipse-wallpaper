"""生成星蚀的星云底片、虹膜与托盘图标。随机种子固定，运行时完全离线。"""
from pathlib import Path
import sys

here = Path(__file__).resolve().parent
work = here.parents[1] / ".build" / "orbit"
sys.path.insert(0, str(work.parent / "lib"))
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

rng = np.random.default_rng(1272)


def field(x, y, n):
    """平滑采样多频率噪声场，周期纹理让虹膜的首尾无缝衔接。"""
    g = rng.standard_normal((512, 512), dtype=np.float32)
    a, b = (x*n) % 512, (y*n) % 512
    i, j = a.astype(np.int32), b.astype(np.int32)
    a = (a-i).astype('f')
    b = (b-j).astype('f')
    # 单精度下的极小负值取余后可能舍入到 512。
    i %= 512
    j %= 512
    a = a*a*(3-2*a)
    b = b*b*(3-2*b)
    return (1-b)*((1-a)*g[j,i]+a*g[j,(i+1)%512])+b*((1-a)*g[(j+1)%512,i]+a*g[(j+1)%512,(i+1)%512])


def clamp(x):
    """将亮度和雾浓度限制在有效范围。"""
    return np.clip(x, 0, 1)


def nebula():
    """多重扭曲的尘埃和电离云环绕星盘，边缘留暗以增强图标可读性。"""
    w,h=3200,1800
    x,y=np.meshgrid(np.linspace(-1.778,1.778,w,dtype='f'),np.linspace(-1,1,h,dtype='f'))
    r=np.hypot(x,y)
    a=np.arctan2(y,x)
    xx=x+.19*np.sin(y*3+x*1.9)
    yy=y+.18*np.sin(x*2.4)+.18*np.sin(x*3.1+y*3.4)
    # 相邻的星云形态共享大尺度扰动，避免出现一团均匀的雾。
    for i in range(4):
        dx=field(xx,yy,1.65*2**i)
        dy=field(xx,yy,1.65*2**i)
        xx=xx+.13*dx*.44**i
        yy=yy+.13*dy*.44**i
    f=0
    for i in range(10):
        f=f+field(xx,yy,3*2**i)*.68**i
    belt=np.exp(-((y-.06+.14*np.sin(5*x)+.17*np.cos(x*4)+.085*f)/.44)**2)
    glow=np.exp(-((r-.67+.05*f)/.38)**2)
    swirl=clamp(.42+.19*f)
    n=clamp(.3+.09*f+.29*belt+.2*glow)
    light=(.46*glow+.65*belt)*np.exp(-.47*r*r)
    fil=np.exp(-abs(f+.65)*2.4)*light
    color=np.zeros((h,w,3),dtype='f')
    for k,(base,cyan,blue,hot) in enumerate(zip([2,4,12],[5,136,169],[45,46,120],[255,112,33])):
        color[:,:,k]=base + cyan*light*(swirl**2+.25*fil) + blue*n**3*(.33+glow*.45)
        color[:,:,k]+=hot*fil**2*(.5+.5*np.sin(a*5+.7))*.48
        color[:,:,k]+=cyan*np.exp(-((r-.65)/.38)**2)*.12
    shade=clamp(1.15-.42*x*x-.42*y*y)
    color*= (.19+.81*shade[:,:,None])
    color+=rng.normal(0,1.35,(h,w,1)).astype('f')
    im=Image.fromarray(np.uint8(np.clip(color,0,255)))
    d=ImageDraw.Draw(im,'RGBA')
    for _ in range(17000):
        sx,sy=rng.integers(0,[w,h])
        s=rng.random()**7*1.65+.25
        tint=[(168,222,255),(255,197,125),(235,243,255)][rng.integers(3)]
        d.ellipse((sx-s,sy-s,sx+s,sy+s),tint+(int(27+rng.random()*160),))
    # 少量星芒用于区分远近，中心区域由三维物体自行投射辉光。
    for _ in range(143):
        sx,sy=rng.integers(0,[w,h])
        s=2+rng.random()**3*5
        tint=[(82,186,255),(255,155,76),(83,230,255)][rng.integers(3)]
        for k in range(8,0,-1):
            p=s*k*.86
            d.ellipse((sx-p,sy-p,sx+p,sy+p),tint+(int(3+(8-k)**2*1.35),))
        if s>4.5:
            for i in [1,2,3,5]:
                d.line((sx-s*i,sy,sx+s*i,sy),tint+(int(197/i),),2)
                d.line((sx,sy-s*i,sx,sy+s*i),tint+(int(197/i),),2)
        d.ellipse((sx-1.5,sy-1.5,sx+1.5,sy+1.5),(255,255,239,242))
    im.save(here/'深空.jpg',quality=94,subsampling=0)


def iris():
    """沿圆周生成放射纤维、琥珀色瞳缘和分层环沟，供眼球曲面采样。"""
    w,h=3072,768
    u,v=np.meshgrid(np.arange(w,dtype='f')/w,np.arange(h,dtype='f')/h)
    # 通过周期复制纤维条带确保经线处没有突变。
    def vein(count, radius, warp):
        """为不同长度的虹膜纤维提供有弯曲和分叉的轮廓。"""
        t=(u*count+warp)%count
        b=v*radius
        g=rng.standard_normal((radius+2,count),dtype='f')
        i,j=t.astype('i'),b.astype('i')
        t,b=t-i,b-j
        b=b*b*(3-2*b)
        return ((1-b)*((1-t)*g[j,i]+t*g[j,(i+1)%count])+b*((1-t)*g[j+1,i]+t*g[j+1,(i+1)%count])).astype('f')
    a=vein(67,4,0)
    b=vein(338,7,a*.8)
    c=vein(922,13,a*1.8+.6*b)
    f=vein(1900,19,2*a+b+.4*c)
    t=clamp(.57+.21*a+.22*b+.24*c+.16*f)
    edge=clamp((1-v)*6)*clamp(v*14)
    inner=clamp((.35-v+.068*a+.04*b)*6)
    p=clamp(.34+.68*np.exp(-((v-.57)/.37)**2))
    veinlight=(t**2.1*.89+.25)*p*edge
    ring=np.exp(-((v-.28-.026*a-.012*b)/.016)**2)*(.35+t)
    streak=clamp(12*(t-.91))*clamp(.7+b*.3)
    channels=[]
    for black, cool, warm, h0 in zip([1,10,24],[62,237,255],[255,132,27],[190,223,221]):
        tone=black+veinlight*((1-inner)*cool+warm*inner*1.74)
        tone+=h0*(streak*.46+ring*.35)*edge
        tone+=cool*(np.exp(-((v-.962)/.008)**2)*.54+np.exp(-((v-.875)/.036)**2)*t*.31)
        tone+=warm*np.exp(-((v-.024)/.015)**2)*1.32
        channels.append(tone)
    im=Image.fromarray(np.uint8(np.clip(np.stack(channels,axis=-1),0,255)))
    im.save(here/'虹膜.png')
    icon=Image.new('RGBA',(256,256))
    draw=ImageDraw.Draw(icon)
    draw.polygon([(0,128),(72,48),(128,30),(184,48),(256,128),(184,208),(128,226),(72,208)],fill='#ffa177')
    draw.ellipse((45,45,211,211),fill='#220407')
    draw.ellipse((66,66,190,190),fill='#ff3010')
    draw.ellipse((98,98,158,158),fill='#0c0103',outline='#ffa559',width=7)
    draw.ellipse((103,83,125,105),fill='#ffffff')
    icon.save(here/'星蚀.ico',sizes=[(s,s) for s in [16,24,32,48,64,128,256]])


if __name__=='__main__':
    iris()
    nebula()
