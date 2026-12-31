"""Draws the README's figures as SVG from the numbers of real runs on virtax. Run: python docs/figures.py

Every number here comes from a run linked in the README; none is made up or rounded beyond what the README says.
"""
from html import escape
from pathlib import Path

HERE = Path(__file__).parent
NAVY, CORAL, PAPER, INK, MUTED, LINE = "#1B2A4A", "#D6492A", "#F3EFE6", "#1B2A4A", "#5B6475", "#C9C2B4"
SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"


def text(x, y, s, size=15, fill=INK, weight=400, anchor="start", family=SANS, extra=""):
    return f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}" xml:space="preserve" {extra}>{escape(s)}</text>'


def svg(width, height, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{escape(title)}">'
            f'<title>{escape(title)}</title><rect width="{width}" height="{height}" rx="14" fill="{PAPER}"/>{"".join(body)}</svg>\n')


def box(x, y, w, h, lines, fill="#FFFFFF", stroke=NAVY, color=INK, dash=False, bold_first=True):
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="{stroke}" stroke-width="2"{" stroke-dasharray=\"6 5\"" if dash else ""}/>']
    lines = [line for line in lines if line]
    top = y + h / 2 - (len(lines) - 1) * 10 + 5
    for i, line in enumerate(lines):
        out.append(text(x + w / 2, top + i * 20, line, 15 if i == 0 else 13, color if i == 0 else (color if fill != "#FFFFFF" else MUTED), 600 if i == 0 and bold_first else 400, "middle"))
    return "".join(out)


def arrow(x1, y1, x2, y2, label="", color=NAVY, label_dy=-8):
    out = [f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="2" marker-end="url(#head)"/>']
    if label:
        out.append(text((x1 + x2) / 2, (y1 + y2) / 2 + label_dy, label, 12, MUTED, 400, "middle", MONO))
    return "".join(out)


HEAD = f'<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{NAVY}"/></marker></defs>'


def how_it_works():
    b = [HEAD, text(40, 52, "How Selfsame works on virtax", 24, INK, 700), text(40, 78, "Two parts: a detector that proves a clone repeats values, and a guest service that stops it.", 15, MUTED)]
    # Detector
    b.append(text(40, 128, "1  DETECT", 13, CORAL, 700, extra='letter-spacing="2"'))
    b.append(box(40, 145, 170, 74, ["Running machine", "asked nothing"]))
    b.append(arrow(210, 182, 270, 182, "capture"))
    b.append(box(272, 145, 180, 74, ["Rehearsal copy", "programs used once"]))
    b.append(arrow(452, 182, 512, 182, "capture"))
    b.append(box(514, 130, 170, 46, ["Twin A", ""], bold_first=True))
    b.append(box(514, 188, 170, 46, ["Twin B", ""]))
    b.append(text(599, 252, "own network, no way out", 12, MUTED, 400, "middle"))
    b.append(arrow(684, 182, 744, 182, "ask"))
    b.append(box(746, 140, 200, 84, ["Same questions to both", "TLS, HTTP, Redis, MySQL,", "SSH, or your --probe"]))
    b.append(arrow(946, 182, 1006, 182))
    b.append(box(1008, 140, 172, 84, ["REPEATS", "new on every request,", "yet the same in both"], fill=CORAL, stroke=CORAL, color="#FFFFFF"))
    # Repair
    b.append(text(40, 318, "2  REPAIR AND HOLD", 13, CORAL, 700, extra='letter-spacing="2"'))
    b.append(box(40, 335, 180, 92, ["Source machine", "with the Selfsame", "guest service"]))
    b.append(arrow(220, 381, 348, 381, "before-capture", label_dy=-10))
    b.append(box(350, 335, 200, 92, ["Programs stopped", "SIGSTOP, then each", "seen standing still"]))
    b.append(arrow(550, 381, 620, 381, "point", label_dy=-10))
    b.append(box(622, 335, 210, 92, ["Clone starts stopped", "after-start-from-point:", "restart or reload"]))
    b.append(arrow(832, 381, 902, 381))
    b.append(box(904, 335, 276, 92, ["Clone answers", "with its own random state:", "0 copied values in 24,837"], fill=NAVY, stroke=NAVY, color="#FFFFFF"))
    b.append(f'<path d="M450 427 V470 H130 V435" fill="none" stroke="{NAVY}" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#head)"/>')
    b.append(text(290, 492, "source only: selfsame capture calls Release once the point is kept", 12, MUTED, 400, "middle", MONO))
    return svg(1220, 520, b, "How Selfsame works on virtax")


SURVEY = [
    ("database", [("redis:8", "r"), ("valkey:8", "r"), ("keydb", "r"), ("mysql:8.4", "r"), ("mariadb:11.8", "n"), ("postgres:17", "r"), ("clickhouse:25.8", "r"), ("couchdb:3", "e")]),
    ("web server", [("nginx:1.29", "r"), ("haproxy:3.2", "r"), ("httpd:2.4", "n"), ("caddy:2", "n"), ("traefik:v3", "n"), ("envoy:v1.34", "n"), ("kong:3.9", "x")]),
    ("SSH", [("openssh (Alpine)", "r"), ("sftp (Debian)", "r")]),
    ("app", [("gitea:1", "r"), ("jupyter", "n"), ("phpmyadmin:5", "n"), ("adminer:5", "n"), ("redmine:6", "n"), ("vault:1.20", "n"), ("jenkins lts", "n"), ("keycloak:26.3", "x"), ("syncthing:2", "x")]),
    ("runtime", [("node:24", "r"), ("bun:1", "r"), ("deno:2.9", "r"), ("python:3.13", "r"), ("ruby:3.4", "e"), ("golang:1.25", "r"), ("temurin:21", "r"), ("php:8.4", "n")]),
]


def survey():
    b = [text(40, 52, "17 of 31 widely used images repeat random values or machine identity in a clone", 24, INK, 700),
         text(40, 78, "34 images on real virtax 0.1.27, three rounds each on its own GitHub runner, run 52885546673 on 31 December 2026", 15, MUTED)]
    legend = [("r", "repeats"), ("n", "no repeat seen"), ("e", "nothing random to compare"), ("x", "did not start with my setup")]
    x = 40
    for key, label in legend:
        b.append(tile(x, 98, 22, 22, "", key))
        b.append(text(x + 30, 115, label, 14, INK))
        x += 50 + len(label) * 7.6
    col_w, top = 228, 160
    for c, (kind, items) in enumerate(SURVEY):
        cx = 40 + c * col_w
        b.append(text(cx, top, kind.upper(), 13, CORAL, 700, extra='letter-spacing="2"'))
        for i, (name, key) in enumerate(items):
            b.append(tile(cx, top + 14 + i * 44, col_w - 16, 36, name, key))
    return svg(40 * 2 + col_w * 5 - 16, top + 14 + 9 * 44 + 30, b, "Survey: 17 of 31 widely used images repeat random values or machine identity in a clone")


def tile(x, y, w, h, name, key):
    fill, stroke, color, dash = {"r": (CORAL, CORAL, "#FFFFFF", False), "n": ("#FFFFFF", NAVY, INK, False),
                                 "e": ("#FFFFFF", LINE, MUTED, True), "x": (PAPER, LINE, MUTED, True)}[key]
    out = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="2"{" stroke-dasharray=\"5 4\"" if dash else ""}/>'
    return out + (text(x + 12, y + h / 2 + 5, name, 14, color, 600 if key == "r" else 400, family=MONO) if name else "")


# Copied values seen in a clone, in ms from its first answer: lowest and highest of three clones. Run 52157238680.
WINDOW = [("nginx 1.29", 493, 514, 6809), ("Node.js 24", 197, 198, 6135), ("Python 3.13", 204, 207, 5993), ("Redis 8", 254, 271, 5900)]


def window():
    b = [text(40, 52, "How long a clone hands out its source's values", 24, INK, 700),
         text(40, 78, "Three clones per app and per way, run 52157238680 on 27 December 2026. Without any repair, every clone gave copied values to the end.", 15, MUTED)]
    scale, left, top = 1.2, 200, 130
    for t in range(0, 601, 100):
        x = left + t * scale
        b.append(f'<line x1="{x}" y1="{top - 10}" x2="{x}" y2="{top + len(WINDOW) * 86 - 20}" stroke="{LINE}" stroke-width="1"/>')
        b.append(text(x, top - 18, f"{t} ms", 12, MUTED, 400, "middle"))
    for i, (app, low, high, held) in enumerate(WINDOW):
        y = top + i * 86
        b.append(text(40, y + 22, app, 16, INK, 600))
        b.append(f'<rect x="{left}" y="{y + 6}" width="{high * scale}" height="22" rx="4" fill="{CORAL}"/>')
        b.append(text(left + high * scale + 10, y + 23, f"repair alone: copied for {low} to {high} ms", 13, INK))
        b.append(f'<rect x="{left}" y="{y + 36}" width="4" height="22" fill="{NAVY}"/>')
        b.append(text(left + 14, y + 53, f"held for the capture: 0 copied in {held:,} answers", 13, NAVY, 600))
    return svg(1220, top + len(WINDOW) * 86 + 10, b, "How long a clone hands out its source's values")


RUNS = [("redis", ["redis-server (pid 1), port 6379, redis",
                   "  REPEATS  ACL GENPASS: 5 of 5 the same in both twins, such as 58e8cf8f726684e72684a632eaa23f7fdaacd1974dbc183d7c57259a294a071f",
                   "", "FAIL  1 of 1 random values repeat in a clone."]),
        ("nginx-tls", ["nginx (pid 1), port 8443, https",
                       "  REPEATS  TLS server random: 5 of 5 the same in both twins, such as eb40cfc6de919364a95d9ecbcf427f651807e7834727b3e087128a6cf32cc1a7",
                       "  differs  TLS key share", "", "FAIL  1 of 2 random values repeat in a clone."]),
        ("node", ["node (pid 1), port 8080, http",
                  "  REPEATS  crypto.randomUUID: 5 of 5 the same in both twins, such as 34d8b87d-cf06-4487-b750-370d48778e88",
                  "  REPEATS  crypto.randomBytes: 5 of 5 the same in both twins, such as cb7f24a42aa6c5080cd90892b77f311f",
                  "  REPEATS  Math.random: 5 of 5 the same in both twins, such as 0.14136293493424756",
                  "", "FAIL  3 of 3 random values repeat in a clone."])]


def terminal():
    b = [f'<rect x="0" y="0" width="1220" height="40" rx="14" fill="{NAVY}"/><rect x="0" y="20" width="1220" height="20" fill="{NAVY}"/>']
    for i, c in enumerate(["#FF7A55", "#F3EFE6", "#8A93A6"]):
        b.append(f'<circle cx="{24 + i * 20}" cy="20" r="6" fill="{c}"/>')
    b.append(text(610, 25, "selfsame check, three machines on virtax, run 51994342067", 13, PAPER, 400, "middle", SANS))
    y = 70
    for name, lines in RUNS:
        b.append(text(24, y, f"$ node src/cli.ts check {name}", 14, CORAL, 600, family=MONO))
        y += 24
        for line in lines:
            if line:
                color = CORAL if "REPEATS" in line or line.startswith("FAIL") else (MUTED if "differs" in line else INK)
                b.append(text(24, y, line, 13, color, 600 if line.startswith("FAIL") else 400, family=MONO))
            y += 20
        y += 16
    return svg(1220, y - 4, [f'<rect width="1220" height="{y - 4}" rx="14" fill="#FFFFFF"/>'] + b, "Real output of selfsame check on three machines")


if __name__ == "__main__":
    for name, draw in [("how-it-works", how_it_works), ("survey", survey), ("window", window), ("check", terminal)]:
        (HERE / f"{name}.svg").write_text(draw(), encoding="utf-8", newline="\n")
        print(name)
