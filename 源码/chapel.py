"""绘制两侧彩窗，保留中央的星云负空间，供三维星轨和荆冠共用。"""
from pathlib import Path
from math import cos, sin, pi, tau
from random import Random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

base = Path(__file__).resolve().parent
rng = Random(3719)
scale = 2
panel = Image.new("RGB", (960 * scale, 1080 * scale))
pen = ImageDraw.Draw(panel)
edge = (90, 54, 56)
soot = (8, 3, 7)


# 使用双倍采样保留细铅条和金属反光，最终统一缩小。
def line(points, width, color):
    pen.line([(round(x * scale), round(y * scale)) for x, y in points],
             fill=color, width=max(1, round(width * scale)), joint="curve")


# 多层交叠的边缘分别模拟凹槽、背光和内侧亮边。
def relief(points, width):
    for k, col in [(1, (46, 19, 23)), (.9, (7, 3, 8)), (.58, (31, 11, 16)), (.33, (63, 29, 33)), (.17, (17, 5, 9))]:
        line(points, k * width, col)


# 尖拱向上逐段收窄，给彩窗外框、石柱和窄窗共用。
def vault(x, y, width, height, floor):
    arc = [(x + width * sin(t), y + height * (1 - cos(t)) ** .53) for t in np.linspace(0, pi / 2, 48)]
    # 内侧的弧线从拱肩垂直落到窗底。
    return [(x - width, floor)] + [(2*x-px, py) for px, py in reversed(arc)] + arc + [(x+width, floor)]


# 在窗棂内绘制有明暗差的红玻璃，保留边缘暗铅条。
def pane(points, color):
    pen.polygon([(round(x * scale), round(y * scale)) for x, y in points], fill=color)


# 绘制圆形花窗，辐条收成花瓣，内外两圈错位避免平直栅格。
def rosette(x, y, r, count):
    for i in range(count):
        a = i*tau/count
        pts = []
        for t in np.linspace(0, tau, 64):
            length = (.49 + .32*cos(t))*r
            tangent = .104*r*sin(t)*(.9+.23*cos(t))
            pts.append((x+cos(a)*length-sin(a)*tangent, y+sin(a)*length+cos(a)*tangent))
        pane(pts, (rng.randrange(90,203), 14, 22))
        line(pts, 2.6, (46, 18, 25))
        line(pts[:30], 1.2, (179, 55, 56))
        a += pi/count
        line([(x+r*k*cos(a),y+r*k*sin(a)) for k in (.42,.96)], 2, edge)
    for radius, width in [(1.08, 9), (.98, 6), (.87, 3), (.28, 9), (.16, 3)]:
        pts = [(x+r*radius*cos(t),y+r*radius*sin(t)) for t in np.linspace(0,tau,181)]
        relief(pts,width)
    for i in range(count*3):
        a = i*tau/(count*3)
        line([(x+r*k*cos(a),y+r*k*sin(a)) for k in (.9,.95)], 2, (131, 38, 41))


# 一侧使用主窗和较窄的副窗，底端将被远处的雾遮盖。
for x, y, width, floor in [(42, 200, 48, 1110), (217, 127, 101, 1030), (378, 285, 39, 870)]:
    for offset, line_width in [(35, 18), (19, 8), (11, 13), (0, 7)]:
        relief(vault(x,y-offset*2,width+offset,2.52*(width+offset),floor),line_width)
    for i in (-1,0,1):
        center = x+i*width*.6
        top = y+width*(3.06-.16*(i==0))
        w = width*.266
        pts = vault(center,top,w,2.5*w,floor)
        pane(pts,(118,14,20))
        for j in range(10):
            yy=top+2.5*w+j*52
            if yy+48>floor:
                break
            pane([(center-w,yy),(center,yy+12),(center+w,yy),(center+w,yy+50),(center,yy+38),(center-w,yy+50)],
                 (rng.randint(120,198),21,27))
            line([(center-w,yy),(center+w,yy)],5,soot)
            line([(center-w,yy-24),(center,yy),(center+w,yy-24)],1.6,(55,6,12))
            line([(center-w,yy+24),(center,yy),(center+w,yy+24)],1.6,(55,6,12))
        relief(pts,7)
        line([(center,top+10),(center,floor)],1.5,(57,9,12))
    rosette(x,y+width*2.06,width*.839,12 if width>60 else 8)
    for side in (-1,1):
        for i in (0,6,13,23):
            xx=x+side*(width+44+i)
            relief([(xx,0),(xx,floor)],11)
        for height in (y+width*2.82,y+width*3.09,floor-70):
            for delta in (0,6,14):
                line([(x+side*(width+26),height+delta),(x+side*(width+79),height+delta)],4,(52,19,22))
for k in range(5):
    pts=[(432+13*k+700*(1-cos(t)),850-80*k-1030*sin(t)) for t in np.linspace(0,pi/2,96)]
    relief(pts,12 if k%2==0 else 6)
for i in range(110):
    x=rng.randint(5,925)
    top=rng.uniform(-12,108)
    y=rng.uniform(top+4,top+138)
    line([(x,0),(x,y)],.65,(38,9,16))
    if i%4==0:
        pane([(x-3,y),(x,y-10),(x+3,y),(x,y+10)],(rng.randint(72,154),16,21))

# 玻璃发光分成贴近窗格的辉光和大范围雾光，细节在同一深度层完成，运行时只需要一次采样。
panel=panel.resize((1440,1620),Image.Resampling.LANCZOS)
h,w=panel.height,panel.width
y,x=np.ogrid[:h,:w]
x=x.astype('f')/1.5
y=y.astype('f')/1.5
rgb=np.asarray(panel,'f')
glow=Image.fromarray(np.clip(rgb[:,:,0]-66,0,255).astype('uint8'))
for radius, amount in [(9,.52),(48,.53),(125,.51)]:
    rgb+=np.asarray(glow.filter(ImageFilter.GaussianBlur(radius)),'f')[:,:,None]*np.array([amount,.066*amount,.095*amount],'f')
focus=np.exp(-((x-224)/228)**2-((y-584)/394)**2)
rgb*= (.27+.66*focus)[:,:,None]
panel=Image.fromarray(np.clip(rgb,0,255).astype('uint8'))
full=Image.new('RGB',(2*w,h))
full.paste(panel)
full.paste(ImageOps.mirror(panel),(w,0))
# 以原星云的细节形成横向暗红薄雾。雾气不对称，减弱建筑左右镜像的重复感。
sky=Image.open(base/'裂隙.jpg').convert('RGB')
cloud=np.asarray(sky,'f')[:,:,0]/255
x=np.arange(2*w,dtype='f')[None,:]/1.5
haze=np.exp(-((y-930)/181)**2)+.52*np.exp(-((y-552)/292)**2)
center=np.exp(-((x-960)/636)**4)
mist=(.105*center+.48*cloud*center+.07)*haze
result=np.asarray(full,'f')*(1-.6*np.exp(-((y-980)/124)**2))[:,:,None]
result+=np.array([11,2,6],'f')+mist[:,:,None]*np.array([212,18,27],'f')
result+=np.random.default_rng(35).normal(0,1.45,(h,2*w,1)).astype('f')
Image.fromarray(np.clip(result,0,255).astype('uint8')).save(base/'彩窗.jpg',quality=95,subsampling=0)
