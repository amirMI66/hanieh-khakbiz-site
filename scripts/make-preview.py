# Copies dist/ to ../preview with relative links, so the pages work when opened
# from a folder or a file viewer (no server). Usage: python3 scripts/make-preview.py
import re, os, shutil
here = os.path.dirname(os.path.abspath(__file__))
dist = os.path.join(here, '..', 'dist')
root = os.path.abspath(os.path.join(here, '..', '..', 'preview'))
shutil.rmtree(root, ignore_errors=True); shutil.copytree(dist, root)
def conv(v, pre):
    if not v.startswith('/') or v.startswith('//'): return v
    path, _, frag = v.partition('#'); path, _, q = path.partition('?')
    if path.endswith('/'): path += 'index.html'
    out = pre + path.lstrip('/')
    return out + ('?' + q if q else '') + ('#' + frag if frag else '')
for dp, _, fn in os.walk(root):
    for f in fn:
        p = os.path.join(dp, f)
        if f.endswith('.css'):
            s = open(p).read(); open(p, 'w').write(s.replace('url(/assets/', 'url(./'))
        if not f.endswith('.html'): continue
        pre = '../' * os.path.relpath(p, root).count('/') or './'
        s = open(p).read()
        s = re.sub(r'(href|src|data-booking)="([^"]*)"', lambda m: f'{m.group(1)}="{conv(m.group(2), pre)}"', s)
        s = re.sub(r'srcset="([^"]*)"', lambda m: 'srcset="' + ', '.join(' '.join([conv(x.split()[0], pre)] + x.split()[1:]) for x in m.group(1).split(',')) + '"', s)
        open(p, 'w').write(s)
print('preview written to', root)
