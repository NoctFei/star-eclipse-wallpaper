"""将依赖和贴图嵌入本地网页，供浏览器预览和桌面宿主共用。"""
from pathlib import Path
import base64

here=Path(__file__).resolve().parent
lib=here/'vendor'/'three'
js=(here/'scene.js').read_text(encoding='utf8')
for key,file,kind in [('CLOUD_DATA','裂隙.jpg','jpeg'),('CHAPEL_DATA','彩窗.jpg','jpeg'),('ROCK_DATA','岩层.jpg','jpeg'),('EYE_DATA','虹膜.png','png'),('OCEAN_DATA','深空.jpg','jpeg')]:
    src=base64.b64encode((here/file).read_bytes()).decode('ascii')
    js=js.replace(key,'data:image/'+kind+';base64,'+src)
html=(here/'wall.html').read_text(encoding='utf8')
dep='/*\n'+(lib/'LICENSE.txt').read_text(encoding='utf8')+'\n*/\n'+(lib/'three.min.js').read_text(encoding='utf8')
(here.parent/'星蚀.html').write_text(html.replace('THREEDATA',dep).replace('SCENEDATA',js),encoding='utf8')
