"""Assemble the single-file page from its sources.

    python3 build.py        -> writes tiny-town.html

config/economy.jsonc  tiers, goods, recipes, business set-ups, homes, the outside world
config/settings.jsonc behaviour settings: households, prices, decisions, shocks
config/town.jsonc     the starting town
src/sim/*.js          the simulation, one file per part, in the order of src/sim/manifest.json (no browser code;
                      src/core.js loads the same files in Node for the tests)
src/ui.js             drawing, inspector, controls
src/shell.html        page structure and styles, with /*CORE*/ and /*UI*/ placeholders

The config files are JSON with comments. In the page, the three are parsed and inlined as TOWN_CONFIG just before the core.
"""
import json
from pathlib import Path

here = Path(__file__).parent


def parse_jsonc(text):
    """JSON with // and /* */ comments and trailing commas (the same rules as parseJsonc in core.js)."""
    out, i, n = [], 0, len(text)

    def skip_gap(j):
        while True:
            while j < n and text[j].isspace():
                j += 1
            if text.startswith('//', j):
                while j < n and text[j] != '\n':
                    j += 1
            elif text.startswith('/*', j):
                e = text.find('*/', j + 2)
                j = n if e < 0 else e + 2
            else:
                return j

    while i < n:
        c = text[i]
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == '\\' else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text.startswith('//', i) or text.startswith('/*', i):
            i = skip_gap(i)
            out.append(' ')
        elif c == ',' and skip_gap(i + 1) < n and text[skip_gap(i + 1)] in '}]':
            i = skip_gap(i + 1)
        else:
            out.append(c)
            i += 1
    return json.loads(''.join(out))


config = {name: parse_jsonc((here / 'config' / f'{name}.jsonc').read_text()) for name in ('economy', 'settings', 'town')}
sim_files = json.loads((here / 'src/sim/manifest.json').read_text())
core = 'const TOWN_CONFIG = ' + json.dumps(config, ensure_ascii=False) + ';\n' + '\n'.join((here / 'src/sim' / f).read_text() for f in sim_files)
shell = (here / 'src/shell.html').read_text()
page = shell.replace('/*CORE*/', core).replace('/*UI*/', (here / 'src/ui.js').read_text())
(here / 'tiny-town.html').write_text(page)
print(f'wrote tiny-town.html ({len(page):,} bytes)')
