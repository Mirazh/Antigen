#!/bin/zsh
# usage: render.sh <svg> ; pads viewBox to square so qlmanage shows the whole frame
S=/private/tmp/claude-501/-Users-denissidorenko-WebstormProjects-Antigen/65db9858-b686-4c51-a789-4de75ea494b4/scratchpad
SRC="$1"; B=$(basename "$SRC")
mkdir -p $S/build/pad $S/build/render
python3 - "$SRC" "$S/build/pad/$B" <<'PY'
import sys,re
src,dst=sys.argv[1],sys.argv[2]
s=open(src,encoding='utf-8').read()
m=re.search(r'viewBox="0 0 (\d+) (\d+)"',s)
w,h=int(m.group(1)),int(m.group(2))
off=(w-h)/2
s=s.replace(m.group(0),'viewBox="0 %g %d %d"'%(-off,w,w),1)
s=re.sub(r'width="%d" height="%d"'%(w,h),'width="%d" height="%d"'%(w,w),s,count=1)
open(dst,'w',encoding='utf-8').write(s)
PY
qlmanage -t -s 1280 -o $S/build/render "$S/build/pad/$B" >/dev/null 2>&1
echo "$S/build/render/$B.png"
