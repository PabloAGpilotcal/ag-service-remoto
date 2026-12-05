"""Genera las ilustraciones SVG de la app: portada tecnológica y fondos de campo."""
import math, os

W, H = 1600, 1000
OUT = os.path.join(os.path.dirname(__file__), '..', 'img')
os.makedirs(OUT, exist_ok=True)

VERDE = '#2f7d32'; VERDE_OSC = '#1d5220'; VERDE_CLARO = '#4caf50'
AMARILLO = '#f2c300'; NEGRO = '#151a16'; VIDRIO = '#9fd3e6'


def svg(body, defs=''):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice"><defs>{defs}</defs>{body}</svg>'


def cielo(id_, c1, c2, c3=None):
    stops = f'<stop offset="0" stop-color="{c1}"/><stop offset="0.7" stop-color="{c2}"/>' + (f'<stop offset="1" stop-color="{c3}"/>' if c3 else '')
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="0" y2="1">{stops}</linearGradient>'


def surcos(horizonte, vx, c_a, c_b, n=34, abajo=H):
    """Franjas en perspectiva desde un punto de fuga."""
    out = []
    ancho = 5200
    for i in range(n):
        x0 = vx - ancho / 2 + i * ancho / n
        x1 = x0 + ancho / n
        col = c_a if i % 2 == 0 else c_b
        out.append(f'<polygon points="{vx},{horizonte} {vx},{horizonte} {x1:.0f},{abajo} {x0:.0f},{abajo}" fill="{col}"/>')
        # convertir a triángulo fino que nace en el punto de fuga
    return ''.join(out).replace(f'{vx},{horizonte} {vx},{horizonte}', f'{vx - 2},{horizonte} {vx + 2},{horizonte}')


def lomas(horizonte, color, amp=26, fase=0):
    pts = [f'0,{horizonte + 40}']
    for x in range(0, W + 41, 40):
        y = horizonte - amp * (0.6 + 0.4 * math.sin(x / 210 + fase)) - 10 * math.sin(x / 63 + fase * 2)
        pts.append(f'{x},{y:.1f}')
    pts.append(f'{W},{horizonte + 40}')
    return f'<polygon points="{" ".join(pts)}" fill="{color}"/>'


def rueda(cx, cy, r, llanta=AMARILLO):
    tacos = ''.join(
        f'<rect x="{cx - r * 0.09:.1f}" y="{cy - r - r * 0.06:.1f}" width="{r * 0.18:.1f}" height="{r * 0.16:.1f}" fill="{NEGRO}" transform="rotate({a} {cx} {cy})"/>'
        for a in range(0, 360, 20))
    return (tacos + f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#20262a"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r * 0.58:.1f}" fill="{llanta}"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r * 0.22:.1f}" fill="#8a7a10"/>'
            f'<circle cx="{cx - r * 0.2:.1f}" cy="{cy - r * 0.2:.1f}" r="{r * 0.4:.1f}" fill="#fff" opacity=".12"/>')


def sombra(cx, cy, rx, ry=14):
    return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="#000" opacity=".28"/>'


def antena(x, y):
    return f'<rect x="{x - 3}" y="{y - 16}" width="6" height="16" fill="#cfd8dc"/><ellipse cx="{x}" cy="{y - 20}" rx="22" ry="11" fill="{AMARILLO}"/><ellipse cx="{x - 6}" cy="{y - 23}" rx="9" ry="4" fill="#fff" opacity=".45"/>'


def tractor(x, y, s=1.0, con_antena=True):
    """Tractor de perfil mirando a la derecha; (x,y) = punto en el suelo bajo la rueda trasera."""
    g = [sombra(160, 4, 230)]
    g.append(f'<path d="M150,-150 L360,-150 Q392,-150 395,-118 L398,-88 L150,-88 Z" fill="{VERDE}"/>')
    g.append(f'<rect x="150" y="-150" width="250" height="14" fill="{VERDE_CLARO}" opacity=".55"/>')
    g.append(f'<rect x="372" y="-136" width="24" height="40" rx="4" fill="#2a2f2c"/>')
    for k in range(5):
        g.append(f'<rect x="{376}" y="{-132 + k * 8}" width="16" height="3" fill="#59615c"/>')
    g.append(f'<rect x="238" y="-215" width="12" height="70" fill="#3a3f3c"/>')
    g.append(f'<path d="M40,-110 L60,-268 L182,-268 L196,-110 Z" fill="{VERDE_OSC}"/>')
    g.append(f'<path d="M58,-122 L74,-252 L170,-252 L182,-122 Z" fill="{VIDRIO}" opacity=".85"/>')
    g.append(f'<path d="M74,-252 L118,-252 L92,-122 L58,-122 Z" fill="#fff" opacity=".18"/>')
    g.append(f'<rect x="44" y="-284" width="156" height="18" rx="6" fill="{VERDE}"/>')
    g.append(f'<rect x="44" y="-268" width="156" height="5" fill="{AMARILLO}"/>')
    if con_antena:
        g.append(antena(120, -284))
    g.append(f'<path d="M-6,-70 A100,100 0 0 1 194,-70 L194,-58 L-6,-58 Z" fill="{VERDE}"/>')
    g.append(rueda(94, -78, 78))
    g.append(rueda(320, -46, 46))
    g.append(f'<rect x="-30" y="-62" width="40" height="10" fill="#3a3f3c"/>')
    return f'<g transform="translate({x},{y}) scale({s})">{"".join(g)}</g>'


def sembradora(x, y, s=1.0):
    g = [sombra(-170, 4, 190, 10)]
    g.append(f'<rect x="-340" y="-74" width="320" height="16" fill="{VERDE_OSC}"/>')
    g.append(f'<rect x="-36" y="-66" width="60" height="8" fill="#3a3f3c"/>')
    for k in range(6):
        bx = -330 + k * 52
        g.append(f'<rect x="{bx}" y="-120" width="34" height="48" rx="5" fill="{AMARILLO}"/>')
        g.append(f'<rect x="{bx + 4}" y="-116" width="26" height="8" fill="#fff" opacity=".3"/>')
        g.append(f'<rect x="{bx + 10}" y="-60" width="12" height="34" fill="{VERDE}"/>')
        g.append(f'<circle cx="{bx + 16}" cy="-18" r="17" fill="#2b3236"/><circle cx="{bx + 16}" cy="-18" r="7" fill="#8f979b"/>')
    return f'<g transform="translate({x},{y}) scale({s})">{"".join(g)}</g>'


def cosechadora(x, y, s=1.0):
    g = [sombra(250, 4, 330)]
    g.append(f'<path d="M0,-90 L0,-250 Q0,-270 20,-270 L330,-270 L360,-210 L380,-90 Z" fill="{VERDE}"/>')
    g.append(f'<rect x="10" y="-260" width="310" height="10" fill="{VERDE_CLARO}" opacity=".5"/>')
    g.append(f'<path d="M40,-270 L60,-330 L270,-330 L290,-270 Z" fill="{VERDE_OSC}"/>')
    g.append(f'<rect x="52" y="-322" width="226" height="10" fill="{AMARILLO}" opacity=".9"/>')
    g.append(f'<path d="M300,-210 L318,-350 L440,-350 L452,-210 Z" fill="{VERDE_OSC}"/>')
    g.append(f'<path d="M316,-222 L330,-336 L430,-336 L440,-222 Z" fill="{VIDRIO}" opacity=".85"/>')
    g.append(f'<rect x="306" y="-366" width="150" height="18" rx="6" fill="{VERDE}"/>')
    g.append(antena(380, -366))
    g.append(f'<path d="M30,-300 L-180,-380 L-186,-366 L24,-282 Z" fill="{VERDE_OSC}"/>')
    g.append(f'<rect x="20" y="-180" width="250" height="40" rx="6" fill="{AMARILLO}" opacity=".85"/>')
    g.append(f'<rect x="30" y="-170" width="230" height="6" fill="#fff" opacity=".3"/>')
    # cabezal
    g.append(f'<path d="M380,-120 L600,-120 L640,-40 L380,-40 Z" fill="{AMARILLO}"/>')
    g.append(f'<rect x="380" y="-52" width="262" height="14" fill="#c9a300"/>')
    for k in range(10):
        g.append(f'<polygon points="{392 + k * 25},-38 {404 + k * 25},-38 {398 + k * 25},-18" fill="#9aa1a4"/>')
    g.append(f'<circle cx="520" cy="-130" r="46" fill="none" stroke="{VERDE_OSC}" stroke-width="8"/>')
    for a in range(0, 360, 45):
        g.append(f'<line x1="520" y1="-130" x2="{520 + 46 * math.cos(math.radians(a)):.1f}" y2="{-130 + 46 * math.sin(math.radians(a)):.1f}" stroke="{VERDE_OSC}" stroke-width="5"/>')
    g.append(rueda(300, -86, 86))
    g.append(rueda(70, -50, 50))
    # polvo
    for k in range(9):
        g.append(f'<circle cx="{-40 - k * 46}" cy="{-30 - (k % 3) * 26}" r="{38 + k * 6}" fill="#e9d6a0" opacity="{0.22 - k * 0.02:.2f}"/>')
    return f'<g transform="translate({x},{y}) scale({s})">{"".join(g)}</g>'


def pulverizadora(x, y, s=1.0):
    g = [sombra(200, 4, 260)]
    # botalón detrás, de lado a lado
    g.append(f'<rect x="-900" y="-150" width="2200" height="12" fill="{VERDE_OSC}"/>')
    g.append(f'<path d="M-900,-150 L-700,-200 L-500,-150 L-300,-200 L-100,-150 L100,-200 L300,-150 L500,-200 L700,-150 L900,-200 L1100,-150 L1300,-200" fill="none" stroke="{VERDE_OSC}" stroke-width="5"/>')
    for k in range(-18, 26):
        nx = k * 50
        g.append(f'<polygon points="{nx},-138 {nx - 26},-60 {nx + 26},-60" fill="#e8f4f8" opacity=".35"/>')
        g.append(f'<rect x="{nx - 3}" y="-140" width="6" height="10" fill="{AMARILLO}"/>')
    # chasis alto
    g.append(f'<rect x="20" y="-250" width="330" height="70" rx="10" fill="{VERDE}"/>')
    g.append(f'<rect x="30" y="-240" width="200" height="10" fill="{VERDE_CLARO}" opacity=".5"/>')
    g.append(f'<ellipse cx="140" cy="-262" rx="120" ry="40" fill="#e9eef0"/>')
    g.append(f'<ellipse cx="120" cy="-276" rx="70" ry="14" fill="#fff" opacity=".6"/>')
    g.append(f'<path d="M260,-240 L276,-360 L392,-360 L404,-240 Z" fill="{VERDE_OSC}"/>')
    g.append(f'<path d="M274,-252 L288,-346 L382,-346 L392,-252 Z" fill="{VIDRIO}" opacity=".85"/>')
    g.append(f'<rect x="264" y="-376" width="146" height="18" rx="6" fill="{VERDE}"/>')
    g.append(antena(336, -376))
    g.append(f'<rect x="70" y="-180" width="14" height="110" fill="#3a3f3c"/><rect x="300" y="-180" width="14" height="110" fill="#3a3f3c"/>')
    g.append(rueda(77, -60, 60))
    g.append(rueda(307, -60, 60))
    return f'<g transform="translate({x},{y}) scale({s})">{"".join(g)}</g>'


def sol(cx, cy, r, c='#fff6c8'):
    return (f'<circle cx="{cx}" cy="{cy}" r="{r * 3}" fill="{c}" opacity=".18"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r * 1.7}" fill="{c}" opacity=".3"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{c}"/>')


def nubes(seed=0):
    out = []
    for i, (x, y, s) in enumerate([(220, 150, 1.0), (900, 110, 1.3), (1320, 210, .8)]):
        x = (x + seed * 140) % W
        out.append(f'<g opacity=".75" transform="translate({x},{y}) scale({s})"><ellipse cx="0" cy="0" rx="90" ry="26" fill="#fff"/><ellipse cx="40" cy="-18" rx="56" ry="30" fill="#fff"/><ellipse cx="-36" cy="-10" rx="44" ry="22" fill="#fff"/></g>')
    return ''.join(out)


def guardar(nombre, contenido):
    with open(os.path.join(OUT, nombre), 'w') as f:
        f.write(contenido)


# 1. Lote sembrado (amanecer, soja/maíz chico)
HZ = 560
guardar('fondo-lote.svg', svg(
    '<rect width="1600" height="1000" fill="url(#c1)"/>' + sol(1180, 470, 60) + nubes(0)
    + lomas(HZ, '#6f8f5a', 30, 1) + lomas(HZ + 8, '#5d7d48', 18, 3)
    + surcos(HZ, 760, '#4f8a2c', '#6b4a2e')
    + f'<rect y="{HZ}" width="1600" height="440" fill="url(#bruma)"/>',
    cielo('c1', '#ffb36b', '#ffe2a8', '#fff3d6') + '<linearGradient id="bruma" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3d6" stop-opacity=".3"/><stop offset=".35" stop-color="#fff3d6" stop-opacity="0"/></linearGradient>'))

# 2. Cosechadora en trigo
guardar('fondo-cosechadora.svg', svg(
    '<rect width="1600" height="1000" fill="url(#c2)"/>' + sol(300, 260, 50) + nubes(2)
    + lomas(600, '#c9a95c', 22, 2) + surcos(600, 900, '#d9b65a', '#e8c873')
    + '<rect y="600" width="1600" height="400" fill="url(#calor)"/>'
    + '<polygon points="0,1000 0,760 600,690 760,1000" fill="#b99545" opacity=".55"/>'
    + cosechadora(560, 860, 1.05),
    cielo('c2', '#5aa0d8', '#bfe0f2', '#f7ecc8') + '<linearGradient id="calor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7ecc8" stop-opacity=".3"/><stop offset=".3" stop-color="#f7ecc8" stop-opacity="0"/></linearGradient>'))

# 3. Tractor sembrando
guardar('fondo-tractor.svg', svg(
    '<rect width="1600" height="1000" fill="url(#c3)"/>' + nubes(1)
    + lomas(580, '#8aa66e', 26, 4) + surcos(580, 500, '#7a5534', '#5f3f25')
    + '<rect y="580" width="1600" height="420" fill="url(#b3)"/>'
    + ''.join(f'<path d="M{x},{y} q12,-10 24,0 q12,-10 24,0" fill="none" stroke="#2b2b2b" stroke-width="4"/>' for x, y in [(1100, 230), (1160, 260), (1060, 290), (1220, 210)])
    + sembradora(780, 860, 1.0) + tractor(820, 860, 1.05),
    cielo('c3', '#7cc0ee', '#d4ecf8') + '<linearGradient id="b3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d4ecf8" stop-opacity=".3"/><stop offset=".3" stop-color="#d4ecf8" stop-opacity="0"/></linearGradient>'))

# 4. Pulverizadora
guardar('fondo-pulverizadora.svg', svg(
    '<rect width="1600" height="1000" fill="url(#c4)"/>' + sol(1350, 180, 44, '#fffbe6') + nubes(3)
    + lomas(560, '#6c9a58', 28, 5) + surcos(560, 1100, '#3f8f2f', '#57a83f')
    + '<rect y="560" width="1600" height="440" fill="url(#b4)"/>'
    + pulverizadora(620, 880, 1.0),
    cielo('c4', '#89c9f0', '#e6f5fb') + '<linearGradient id="b4" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6f5fb" stop-opacity=".3"/><stop offset=".3" stop-color="#e6f5fb" stop-opacity="0"/></linearGradient>'))

# 5. Portada tecnológica: servicio remoto de noche
estrellas = ''.join(f'<circle cx="{(i * 137) % 1600}" cy="{(i * 61) % 430}" r="{1 + (i % 3) * .6:.1f}" fill="#fff" opacity="{.25 + (i % 5) * .12:.2f}"/>' for i in range(90))
lineas_guia = ''.join(f'<line x1="800" y1="560" x2="{800 + k * 260}" y2="1000" stroke="{AMARILLO}" stroke-width="{2 if k % 2 else 3}" opacity="{.5 if k == 0 else .22}"/>' for k in range(-7, 8))
grilla = ''.join(f'<line x1="0" y1="{y}" x2="1600" y2="{y}" stroke="#4caf50" stroke-opacity="{(y - 560) / 2200:.2f}"/>' for y in [580, 610, 650, 700, 770, 860, 980])
satelite = ('<g transform="translate(1290,150) rotate(-18)">'
            '<rect x="-110" y="-18" width="80" height="36" fill="#1e88e5" stroke="#90caf9" stroke-width="2"/>'
            '<rect x="30" y="-18" width="80" height="36" fill="#1e88e5" stroke="#90caf9" stroke-width="2"/>'
            + ''.join(f'<line x1="{x}" y1="-18" x2="{x}" y2="18" stroke="#90caf9" stroke-width="1.5"/>' for x in (-90, -70, -50, 50, 70, 90))
            + '<rect x="-30" y="-26" width="60" height="52" rx="8" fill="#cfd8dc"/><circle cx="0" cy="40" r="14" fill="#cfd8dc"/></g>')
ondas = ''.join(f'<path d="M{1290 - r * .7:.0f},{190 + r * .7:.0f} A{r},{r} 0 0 0 {1290 - r * .2:.0f},{190 + r:.0f}" fill="none" stroke="{AMARILLO}" stroke-width="3" opacity="{.8 - i * .2:.1f}"/>' for i, r in enumerate((40, 70, 100)))
enlace_sat = f'<path d="M1240,230 Q1080,420 880,560" fill="none" stroke="{AMARILLO}" stroke-width="3" stroke-dasharray="10 12" opacity=".85"/>'
# nodo remoto: notebook con auricular
notebook = (f'<g transform="translate(300,230)">'
            f'<circle r="120" fill="#4caf50" opacity=".1"/><circle r="80" fill="#4caf50" opacity=".14"/>'
            f'<rect x="-70" y="-50" width="140" height="88" rx="8" fill="#20302a" stroke="#4caf50" stroke-width="3"/>'
            f'<rect x="-58" y="-38" width="116" height="64" fill="#0f1c16"/>'
            f'<polyline points="-48,10 -28,-6 -8,4 12,-18 32,-8 48,-24" fill="none" stroke="{AMARILLO}" stroke-width="3"/>'
            f'<rect x="-90" y="38" width="180" height="12" rx="5" fill="#2e3f37"/>'
            f'<path d="M-30,-70 A34,34 0 0 1 30,-70" fill="none" stroke="#cfd8dc" stroke-width="7"/>'
            f'<rect x="-40" y="-78" width="14" height="22" rx="5" fill="#cfd8dc"/><rect x="26" y="-78" width="14" height="22" rx="5" fill="#cfd8dc"/></g>')
enlace_rem = f'<path d="M390,270 Q640,380 760,560" fill="none" stroke="#4caf50" stroke-width="3" stroke-dasharray="10 12" opacity=".9"/>'
pulsos = ''.join(f'<circle cx="{cx}" cy="{cy}" r="7" fill="{c}"/>' for cx, cy, c in [(1080, 420, AMARILLO), (612, 392, '#4caf50'), (980, 496, AMARILLO), (700, 470, '#4caf50')])
guardar('portada.svg', svg(
    '<rect width="1600" height="1000" fill="url(#c5)"/>' + estrellas
    + lomas(560, '#0f2418', 24, 2)
    + '<rect y="560" width="1600" height="440" fill="#0c1a12"/>' + grilla + lineas_guia
    + satelite + ondas + enlace_sat + notebook + enlace_rem + pulsos
    + '<ellipse cx="800" cy="840" rx="380" ry="60" fill="#f2c300" opacity=".08"/>'
    + tractor(640, 850, 0.95),
    cielo('c5', '#050a08', '#0d2016', '#173322')))
print('ok')
