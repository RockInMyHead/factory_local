"""Optional offline phone setup card for a tag already paired by Pair-Tag.ps1."""
import os
from pathlib import Path
import re
import sys
from reportlab.graphics.barcode import qrencoder


def code(payload):
    qr = qrencoder.QRCode(None, qrencoder.QRErrorCorrectLevel.M)
    qr.addData(payload)
    qr.make()
    n = qr.getModuleCount()
    d = ''.join(f'M{x + 4},{y + 4}h1v1h-1z' for y in range(n)
                for x in range(n) if qr.isDark(y, x))
    return (f'<svg viewBox="0 0 {n+8} {n+8}" shape-rendering="crispEdges">'
            f'<rect width="100%" height="100%" fill="white"/><path d="{d}"/></svg>')


def main(ssid):
    if not re.fullmatch(r'UWB-Tag-[0-9]{1,3}-[0-9A-F]{4}', ssid):
        raise ValueError('Invalid AP name')
    folder = Path(os.environ['LOCALAPPDATA']) / 'UwbRoom'
    source = (folder / (ssid + '.txt')).read_text(encoding='ascii')
    match = re.fullmatch(r'Wi-Fi: ' + ssid +
                         r'\nPassword: ([A-Z2-9]{16})\nSetup: http://192\.168\.4\.1/\n?', source)
    if not match:
        raise ValueError('Invalid setup card')
    password = match.group(1)
    html = '''<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Контур · Подключение тэга</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101316;color:#f5f7fb;font:17px/1.45 "Segoe UI",sans-serif}
main{max-width:880px;margin:6vh auto;padding:24px}b{color:#c0ee81}h1{font-size:clamp(26px,4vw,36px);margin:7px 0 23px}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:18px}
article{background:#191d22;border:1px solid #32373e;border-radius:20px;text-align:center;padding:24px}
h2{font-size:20px;margin:0 0 20px}svg{display:block;width:min(100%,246px);margin:0 auto 18px;border-radius:10px}
p{color:#b4bdc8;margin:9px auto;max-width:32ch}code{color:#f5f7fb;user-select:all;font:17px Consolas,monospace}
footer{font-size:15px;margin-top:24px;color:#b4bdc8}strong{font-weight:600}
</style><main><b>КОНТУР  /  UWB</b><h1>Подключение тэга к Wi-Fi</h1>
<section><article><h2>1. Наведите камеру телефона</h2>''' + code(f'WIFI:T:WPA;S:{ssid};P:{password};;') + f'''
<strong>{ssid}</strong><p>Пароль точки<br><code>{password}</code></p>
<p>Останьтесь в сети, даже если телефон предупредит об отсутствии интернета.</p></article>
<article><h2>2. Откройте страницу на телефоне</h2>''' + code('http://192.168.4.1/') + '''
<code>http://192.168.4.1/</code><p>Введите имя и пароль сети 2,4 ГГц, которая связана с ПК через один роутер.</p>
<p>После подключения точка тэга выключится.</p></article></section>
<footer>В «Контуре» появится надпись <b>Wi-Fi</b> с адресом тэга. Храните эту карточку у себя.</footer></main></html>'''
    (folder / (ssid + '.html')).write_text(html, encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1])
