"""Parse the DATEV SKR04 PDF into accounts using word coordinates.

Usage: pdftotext -bbox SKR04.pdf bbox.html
       python3 -I parse_datev_pdf.py bbox.html skr04-parsed.json
The PDF itself is not part of the repository (DATEV material).
"""
import html
import json
import re
import sys
from statistics import median

src, out = sys.argv[1], sys.argv[2]
data = open(src, encoding="utf-8").read()

WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
FOOTNOTE = re.compile(r"(?<=[A-Za-zÄÖÜäöüß.\-%])\d{1,2}\)")
FLAG = re.compile(r"^[A-Z]{1,2}$")

pages = data.split("<page ")[1:]
accounts = []

for page_no, page in enumerate(pages, 1):
    words = [
        dict(x0=float(a), y0=float(b), x1=float(c), y1=float(d), t=html.unescape(t))
        for a, b, c, d, t in WORD.findall(page)
    ]
    for col_lo, col_hi in ((0, 300), (300, 612)):
        col = [w for w in words if col_lo <= w["x0"] < col_hi]
        # account numbers: 4 digits in the number band of this column
        nums = [
            w for w in col
            if re.fullmatch(r"\d{4}", w["t"])
            and 155 + col_lo * 0.79 <= w["x0"] <= 215 + col_lo * 0.79 + 40
        ]
        nums.sort(key=lambda w: w["y0"])
        if not nums:
            continue
        pitches = [b["y0"] - a["y0"] for a, b in zip(nums, nums[1:]) if 0 < b["y0"] - a["y0"] < 20]
        pitch = median(pitches) if pitches else 9.5
        for i, n in enumerate(nums):
            y_next = nums[i + 1]["y0"] if i + 1 < len(nums) else 1e9
            same = [w for w in col if abs(w["y0"] - n["y0"]) < 2]
            after_all = sorted([w for w in same if w["x0"] > n["x1"]], key=lambda w: w["x0"])
            after = []
            for w in after_all:  # stop at a big gap: text further right belongs to another column
                if after and w["x0"] - after[-1]["x1"] > 12:
                    break
                after.append(w)
            # reserved ranges ("R 0051 -59") and numbers without a name are skipped
            if not after or after[0]["t"].startswith("-"):
                continue
            name_x = after[0]["x0"]
            flags = [w["t"] for w in sorted(same, key=lambda w: w["x0"])
                     if w["x1"] <= n["x0"] + 0.5 and w["x0"] >= n["x0"] - 30 and FLAG.match(w["t"])]
            lines = [" ".join(w["t"] for w in after)]
            last_y = n["y0"]
            # continuation lines: same name column, directly below (normal line pitch)
            below = sorted({round(w["y0"], 1) for w in col
                            if n["y0"] + 1 < w["y0"] < y_next - 1 and w["x0"] >= name_x - 2})
            for y in below:
                if y - last_y > pitch * 1.45:
                    break
                lw = sorted([w for w in col if abs(w["y0"] - y) < 1.5 and w["x0"] >= name_x - 2], key=lambda w: w["x0"])
                if not lw or abs(lw[0]["x0"] - name_x) > 2:
                    break
                kept = []
                for w in lw:
                    if kept and w["x0"] - kept[-1]["x1"] > 12:
                        break
                    kept.append(w)
                lines.append(" ".join(w["t"] for w in kept))
                last_y = y
            name = lines[0]
            for part in lines[1:]:
                if name.endswith("-") and part[:1].islower() and not re.match(r"(und|oder|bzw)\b", part):
                    name = name[:-1] + part
                else:
                    name += " " + part
            name = FOOTNOTE.sub("", name)
            name = re.sub(r"\s\d{1,2}\)(?=\s|$)", "", name)
            name = re.sub(r"\s+", " ", name).strip()
            accounts.append({"number": n["t"], "name": name, "flags": flags, "page": page_no})

seen = {}
dups = 0
for a in accounts:
    if a["number"] in seen:
        dups += 1
        continue
    seen[a["number"]] = a
result = sorted(seen.values(), key=lambda a: a["number"])
json.dump(result, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(accounts), "parsed,", len(result), "unique,", dups, "duplicates")
