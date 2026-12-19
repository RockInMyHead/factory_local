"""Package the checked Linux .deb for the existing Node.js installation."""
from pathlib import Path
from hashlib import sha256
import json
import sys

base = Path(__file__).resolve().parent
dest = Path(sys.argv[1])
version = json.loads((base.parent / 'app/package.json').read_text())['version']
body = (dest / f'OpenFactory-Sklad-{version}-amd64.deb').read_bytes()
header = (base / 'header.sh').read_text().replace('__NODE__', (base / 'update.cjs').read_text())
header = header.replace('__HASH__', sha256(body).hexdigest()).replace('__START__', str(header.count('\n') + 1))
out = dest / f'OpenFactory-Update-3417-{version}.run'
out.write_bytes(header.encode() + body)
print(out, sha256(out.read_bytes()).hexdigest())
