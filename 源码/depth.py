"""在本地生成暗星云、旋转尘带和两颗背光行星，运行时分层投影。"""
import sys
from pathlib import Path
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parents[1]/".build"/"lib"))
import numpy as np
from PIL import Image,ImageDraw
from cosmos import field,clamp

rand=np.random.default_rng(915)

def sky():
    """由多尺度扰动构造两条不对称的螺旋云带，中心留出巨眼的暗面。"""
    w,h=2880,1620
    x,y=np.meshgrid(np.linspace(-1.778,1.778,w,dtype='f'),np.linspace(-1,1,h,dtype='f'))
    r=np.hypot(x,y*1.14)
    a=np.arctan2(y*1.14,x)
    angle=a-.67*r-.12*np.sin(a*2)
    u=r*np.cos(angle)
    v=r*np.sin(angle)
    for j in range(4):
        s=.085*.49**j
        f=field(u,v,3*2**j)
        g=field(u+.7,v-1.1,3*2**j)
        u+=s*f
        v+=s*g
    f=np.zeros_like(r)
    for i in range(9):
        f+=field(u*1.15,v*1.4,4*2**i)*.68**i
    swirl=a+1.39*r+.18*np.sin(a*3)+.10*f
    band=np.exp(-((np.sin(swirl-1.32)+.11*np.sin(9*r))/.36)**2)
    lens=np.exp(-((r-.85+.043*f)/.22)**2)
    ring=np.exp(-abs(r-.858+.028*f+.05*np.cos(3*a))*43)
    fil=clamp(.56+.21*f+.08*np.sin(f*3))
    core=(.38*lens+.41*band+.51*ring)*(.128+.98*fil**1.9)
    core+=.24*band*np.exp(-np.abs(f+.69)*2.8)
    core*=clamp((r-.32)*2.4)*clamp((2.16-r)*1.16)
    dust=np.exp(-abs(r-1.04-.13*np.sin(a*4)+.029*f)*17)*.13
    light=clamp(core+dust+.04*fil)
    old=np.array(Image.open(here/"深空.jpg").resize((w,h)),dtype='f')/255
    arr=np.empty((h,w,3),dtype='f')
    # 将近白色的纤细亮边与低亮度冷云分开，着色器可分别调节黑、粉、红三种配色。
    arr[:,:,0]=.008+light*.84+old[:,:,2]*.32
    arr[:,:,1]=.006+.26*light**1.55+old[:,:,1]*.24
    arr[:,:,2]=.022+.20*light+.058*fil+old[:,:,2]*.33
    arr+=rand.normal(0,.004,(h,w,1)).astype('f')
    im=Image.fromarray(np.uint8(clamp(arr)*255))
    d=ImageDraw.Draw(im,"RGBA")
    for j in range(8200):
        x,y=map(int,rand.integers([0,0],[w,h]))
        s=rand.random()**6*1.68+.35
        tint=[(255,222,179),(188,199,255),(255,249,235)][j%3]
        d.ellipse((x-s,y-s,x+s,y+s),tint+(int(rand.uniform(50,198)),))
        if j%95==0:
            for k in range(7,0,-1):
                b=k*(1.8+s)
                d.ellipse((x-b,y-b,x+b,y+b),tint+(int(65/k),))
            d.line((x-12,y,x+12,y),tint+(123,),2)
            d.line((x,y-14,x,y+14),tint+(135,),1)
    im.save(here/"裂隙.jpg",quality=94,subsampling=0)

def rock():
    """生成无接缝的岩层高度图，球面光照由视线与光源共同决定。"""
    x,y=np.meshgrid(np.linspace(-1,1,1024,dtype='f'),np.linspace(-1,1,1024,dtype='f'))
    f=field(x,y,3)
    n=sum(field(x+.048*f,y-.051*f,5*2**i)*.71**i for i in range(8))
    z=clamp(.46+.156*n)
    Image.fromarray(np.uint8(z*255)).save(here/"岩层.jpg",quality=92)

if __name__=="__main__":
    rock()
    sky()
