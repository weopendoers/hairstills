"""Render the approved Hair Stills art with Python 3 and resvg-py==0.6.0."""
from argparse import ArgumentParser
from pathlib import Path
from xml.etree import ElementTree

import resvg_py

BRAND = Path(__file__).resolve().parent
SRC = BRAND.parent / 'src'


def body(path):
    svg = path.read_text(encoding='utf-8')
    ElementTree.fromstring(svg)
    return svg.split('</title>', 1)[1].rsplit('</svg>', 1)[0].strip()


def vector(w, h, art, title='Hair Stills', white=False):
    bg = '<rect width="100%" height="100%" fill="#fff"/>' if white else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img">
<title>{title}</title>
{bg}
{art}
</svg>
'''


def raster(svg, width):
    return resvg_py.svg_to_bytes(svg_string=svg, width=width, skip_system_fonts=True)


def render(output=None):
    icon = body(SRC / 'hair-stills-icon.svg')
    name = body(BRAND / 'hair-stills-wordmark.svg')
    credit = body(BRAND / 'by-opendoers.svg')
    mark = f'<g transform="translate(20 20) scale(0.2395209581) translate(-100 -100)">\n{icon}\n</g>'
    letters = name.replace('<g ', '<g transform="translate(48 2.35) scale(0.1137618)" ', 1)
    header = f'{mark}\n{letters}\n<g transform="translate(48 27)">\n{credit}\n</g>'
    full = 'Hair Stills by OpenDoers'
    yield 'src/hair-stills-header.svg', vector(157, 40, header, full).encode()
    for size in (192, 512):
        yield f'src/icon-{size}.png', raster(vector(200, 200, icon, white=True), size)
    if output:
        for label, w, h, art, title, width in [
            ('icon', 200, 200, icon, 'Hair Stills', 1600),
            ('wordmark', 960, 160, f'<g transform="translate(2.5 3)">{name}</g>', 'Hair Stills', 2880),
            ('logo', 230, 40, f'{mark}\n<g transform="translate(48 5.37) scale(.19)">{name}</g>', 'Hair Stills', 2760),
            ('header', 157, 40, header, full, 2512),
        ]:
            for white in (False, True):
                margin = round(h * .25) if white and label != 'icon' else 0
                drawing = f'<g transform="translate({margin} {margin})">{art}</g>' if margin else art
                svg = vector(w + 2 * margin, h + 2 * margin, drawing, title, white)
                stem = 'hair-stills-' + label + ('-white' if white else '')
                (output / (stem + '.svg')).write_text(svg, encoding='utf-8')
                (output / (stem + '.png')).write_bytes(raster(svg, width // w * (w + 2 * margin)))


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify the three app files without changing them.')
    parser.add_argument('--kit', type=Path, help='Also export standalone SVG and PNG artwork here.')
    args = parser.parse_args()
    if args.kit:
        args.kit.mkdir(parents=True, exist_ok=True)
    for filename, data in render(args.kit):
        target = BRAND.parent / filename
        if args.check:
            if not target.exists() or target.read_bytes() != data:
                raise SystemExit(f'Outdated artwork: {filename}')
        else:
            target.write_bytes(data)
