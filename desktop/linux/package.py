import base64, hashlib, io, json, lzma, sys, tarfile, zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[2]
work=Path(sys.argv[1])
if not (root/'dist/local-warehouse.json').is_file() or (root/'dist/pricing').exists() or not (root/'dist/index.html').exists():
    raise ValueError('Rebuild using npm run build:local before packaging')

def check(data, digest):
    if hashlib.sha256(data).hexdigest()!=digest: raise ValueError('Unexpected download')
electron=(work/'electron.zip').read_bytes()
check(electron,'12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d')
node=(work/'stable.tgz').read_bytes()
if 'sha512-'+base64.b64encode(hashlib.sha512(node).digest()).decode()!=json.loads((work/'stable.json').read_text())['dist']['integrity']:raise ValueError('Node integrity')
app='opt/openfactory/'
res=app+'resources/'
out=io.BytesIO()
files=set()
total=0
def add(name,data=b'',mode=0o644,link=''):
    global total
    if name in files: return
    parent=name.rstrip('/').rpartition('/')[0]
    if parent: add(parent+'/')
    files.add(name)
    h=tarfile.TarInfo('./'+name)
    if name.endswith('/'):h.type=tarfile.DIRTYPE;mode=0o755
    if link:h.type=tarfile.SYMTYPE; h.linkname=link;mode=0o777
    h.size=len(data);h.mode=mode;h.uname=h.gname='root'
    total+=len(data)
    t.addfile(h,io.BytesIO(data))
with tarfile.open(fileobj=out,mode='w:xz',preset=2,format=tarfile.GNU_FORMAT) as t:
    z=zipfile.ZipFile(io.BytesIO(electron))
    for f in z.namelist():
        if f.startswith('/') or '..' in f.split('/'): raise ValueError(f)
        add(app+('openfactory' if f=='electron' else f),z.read(f),0o4755 if f=='chrome-sandbox' else 0o755 if f in ('electron','chrome_crashpad_handler') else 0o644)
    n=tarfile.open(fileobj=io.BytesIO(node))
    add(res+'node',n.extractfile('package/bin/node').read(),0o755)
    add(res+'node-LICENSE',n.extractfile('package/LICENSE').read())
    for src,dest in [('desktop/linux/app','app'),('dist','warehouse/dist'),('server/src','warehouse/server/src'),('server/node_modules','warehouse/server/node_modules')]:
        for path in sorted((root/src).rglob('*')):
            rel=path.relative_to(root/src).as_posix()
            if path.is_symlink() or not path.is_file() or rel.startswith(('downloads/','pricing/','better-sqlite3/build/','better-sqlite3/deps/','.bin/')): continue
            if path.name.startswith(('.env','._','.DS_Store')) or path.suffix in ('.node','.key','.p12','.db'):continue
            add(res+dest+'/'+rel,path.read_bytes())
    for f in ['server/package.json','shared/plans.json','shared/virtualLabel.mjs','shared/uwbSpatial.mjs','tsd/terminal-api.mjs','tsd/wifi.mjs']:
        add(res+'warehouse/'+f,(root/f).read_bytes())
    icon=(root/'desktop/assets/icon.png').read_bytes()
    add(res+'assets/icon.png',icon)
    add('usr/share/pixmaps/openfactory.png',icon)
    add('usr/bin/openfactory',link='/opt/openfactory/openfactory')
    add('usr/share/applications/openfactory.desktop',(root/'desktop/linux/openfactory.desktop').read_bytes())
data=out.getvalue()
out=io.BytesIO()
control=(root/'desktop/linux/control').read_text().strip().replace('@SIZE@',str(total//1024))
with tarfile.open(fileobj=out,mode='w:xz') as t:add('control',control.encode()+b'\n')
dest=work/'OpenFactory-Sklad-1.0.14-amd64.deb'
with dest.open('wb') as package:
    package.write(b'!<arch>\n')
    for name,blob in [('debian-binary',b'2.0\n'),('control.tar.xz',out.getvalue()),('data.tar.xz',data)]:
        package.write(f'{name:<16}{0:<12}{0:<6}{0:<6}{"100644":<8}{len(blob):<10}`\n'.encode()+blob+b'\n'*(len(blob)%2))
print(dest,len(data),len(files))
