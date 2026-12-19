import sys,io,tarfile,hashlib
from pathlib import Path
f=Path(sys.argv[1]).read_bytes()
print(len(f),hashlib.sha256(f).hexdigest(),flush=True)
s=io.BytesIO(f)
assert s.read(8)==b'!<arch>\n'
for name in ['debian-binary','control.tar.xz','data.tar.xz']:
    hdr=s.read(60)
    assert hdr[:16].strip().decode()==name
    size=int(hdr[48:58])
    raw=s.read(size)
    assert len(raw)==size
    s.read(size%2)
    if name=='debian-binary':assert raw==b'2.0\n';continue
    if name=='control.tar.xz':
        print(tarfile.open(fileobj=io.BytesIO(raw)).extractfile('./control').read().decode(),flush=True);continue
    with tarfile.open(fileobj=io.BytesIO(raw),mode='r|xz') as t:
        seen=set()
        for x in t:
            n=x.name
            assert not n.endswith(('.key','.db','.env','.pem','.p12')) and '..' not in n.split('/')
            seen.add(n)
            if n in ('./opt/openfactory/openfactory','./opt/openfactory/resources/node','./opt/openfactory/chrome-sandbox'):
                b=t.extractfile(x).read(20)
                assert b[:4]==b'\x7fELF' and b[18:]==b'>\x00' and x.mode&0o111
                print(n,oct(x.mode))
            if '/dist/assets/AddItemQrDialog-' in n and n.endswith('.js'):
                assert t.extractfile(x).read()==(Path('../dist/assets')/Path(n).name).read_bytes()
                print(n)
        for asset in ('shelf-front-reference-*.webp', 'InfoPanel-*.js', 'InfoPanel-*.css'):
            match, = Path('../dist/assets').glob(asset)
            assert './opt/openfactory/resources/warehouse/dist/assets/' + match.name in seen
        for rel in ('app/main.cjs','app/local-runtime.cjs','warehouse/server/src/index.js','warehouse/server/src/postgres/main.sql','warehouse/server/src/postgres/print-templates.sql','warehouse/server/src/printerDiscovery.js','warehouse/server/src/networkPrint.js','warehouse/server/src/printerRaster.js','warehouse/server/src/ippClient.js','warehouse/server/node_modules/dns-packet/index.js','warehouse/server/src/labelDevices.js','warehouse/server/src/labelTspl.js','warehouse/server/node_modules/pureimage/dist/index.cjs','warehouse/server/src/terminalPrint.js','warehouse/server/node_modules/pdfkit/js/pdfkit.js','warehouse/server/node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf','warehouse/server/src/virtualLabels.js','warehouse/server/src/postgres/virtual-labels.sql','warehouse/shared/virtualLabel.mjs','warehouse/shared/uwbSpatial.mjs','warehouse/server/src/postgres/tracking-height.sql','warehouse/server/src/uwbSharedTag.js','warehouse/server/src/uwbSurvey.js','warehouse/server/src/postgres/virtual-label-specs.sql','warehouse/server/src/terminalSync.js','warehouse/dist/local-warehouse.json','warehouse/tsd/terminal-api.mjs','warehouse/server/node_modules/pg/package.json','warehouse/dist/index.html','warehouse/tsd/wifi.mjs'):
            assert './opt/openfactory/resources/'+rel in seen
        print(len(seen),'OK')
