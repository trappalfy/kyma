"""Simplify brand/kyma-mark-parts.svg into compact polygons for the hero (web) and KymaArt (on-chain).
Reads the five leg paths (dense cubic chains), keeps segment end points, runs Ramer-Douglas-Peucker,
scales into a 1000-wide viewBox and writes JSON + SVG. Usage: python3 scripts/simplify-mark.py <parts.svg> <outdir>"""
import re, sys, json, math
src, outdir = sys.argv[1], sys.argv[2]
s = open(src).read()
paths = re.findall(r'<path id="(leg-\d)" d="([^"]+)"', s)
W, H = 3822, 3900
SCALE = 1000 / W

def pts_of(d):
    nums = [float(x) for x in re.findall(r'-?\d+\.?\d*', d)]
    pts = [(nums[0], nums[1])]
    rest = nums[2:]
    for i in range(0, len(rest), 6):
        pts.append((rest[i + 4], rest[i + 5]))
    return pts

def rdp(pts, eps):
    if len(pts) < 3: return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    n = math.hypot(dx, dy) or 1e-9
    dmax, idx = 0, 0
    for i in range(1, len(pts) - 1):
        x0, y0 = pts[i]
        d = abs(dy * x0 - dx * y0 + x2 * y1 - y2 * x1) / n
        if d > dmax: dmax, idx = d, i
    if dmax > eps:
        return rdp(pts[:idx + 1], eps)[:-1] + rdp(pts[idx:], eps)
    return [pts[0], pts[-1]]

def closed_rdp(pts, eps):
    # split the ring at the farthest point from the start to keep both halves stable
    far = max(range(len(pts)), key=lambda i: math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]))
    a = rdp(pts[:far + 1], eps); b = rdp(pts[far:] + [pts[0]], eps)
    return a[:-1] + b[:-1]

def fmt(v, prec):
    t = f"{v:.{prec}f}"
    if '.' in t: t = t.rstrip('0').rstrip('.')
    return '0' if t in ('', '-0') else t

def to_d(pts, prec):
    out = 'M' + ' '.join(fmt(c * SCALE, prec) for c in pts[0])
    out += 'L' + ' '.join(fmt(x * SCALE, prec) + ' ' + fmt(y * SCALE, prec) for x, y in pts[1:])
    return out + 'Z'

res = {}
for eps, prec, name in [(1.6, 1, 'web'), (3.0, 0, 'chain')]:
    legs = []
    for lid, d in paths:
        p = pts_of(d)
        q = closed_rdp(p, eps)
        legs.append({'id': lid, 'd': to_d(q, prec), 'points': len(q)})
    res[name] = legs
    bbox = [round(W * SCALE, 1), round(H * SCALE, 1)]
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {bbox[0]} {bbox[1]}"><g fill="#0A0A0B">' + ''.join(f'<path id="{l["id"]}" d="{l["d"]}"/>' for l in legs) + '</g></svg>'
    open(f'{outdir}/kyma-mark-parts-{name}.svg', 'w').write(svg)
    print(name, 'eps', eps, [l['points'] for l in legs], 'bytes', sum(len(l['d']) for l in legs))
res['viewBox'] = [0, 0, round(W * SCALE, 1), round(H * SCALE, 1)]
json.dump(res, open(f'{outdir}/kyma-mark-parts.json', 'w'))
