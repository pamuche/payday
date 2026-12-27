"""Parse the DATEV SKR04 PDF into accounts using word coordinates.

Usage: pdftotext -bbox SKR04.pdf bbox.html
       python3 -I parse_datev_pdf.py bbox.html skr04-parsed.json
The PDF itself is not part of the repository (DATEV material).
"""
import html
import json
import re
import sys
from statistics import median_low

WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
FOOTNOTES = re.compile(r"^(\d{1,2}\))+$")
FLAG = re.compile(r"^[A-Z]{1,2}(/[A-Z]{1,2})*$")  # "AV", "F", also "S/AV"
RANGE_NOTE = re.compile(r"[A-Z]{1,2} \d{4}-\d")
YEAR = re.compile(r"Gültig für (\d{4})")

RIGHT_HALF = 299.34  # the Bilanz-/GuV-Posten column of the right half starts exactly here;
                     # names of the left half can run a little past it (up to about x = 312)
NAME_HEIGHT = 7      # smaller words are footnote numbers
LINE_GAP = 10.5     # the line pitch is 8.8; the headings between accounts have a larger gap
WORD_GAP = 12       # a wider gap starts another column


def read_year(pages):
    text = " ".join(html.unescape(w[4]) for w in WORD.findall(pages[0]))
    m = YEAR.search(text)
    if not m:
        raise SystemExit("the PDF does not say 'Gültig für <year>': not a DATEV-Kontenrahmen?")
    return int(m.group(1))


def text_lines(words, x_from):
    """The words right of x_from as lines (top to bottom), each cut at the first wide gap."""
    lines = []
    for w in sorted((w for w in words if w["x0"] >= x_from - 2), key=lambda w: w["y0"]):
        if lines and w["y0"] - lines[-1][0]["y0"] < 2:
            lines[-1].append(w)
        else:
            lines.append([w])
    out = []
    for line in lines:
        line.sort(key=lambda w: w["x0"])
        kept = [line[0]]
        for w in line[1:]:
            if w["x0"] - kept[-1]["x1"] > WORD_GAP:
                break
            kept.append(w)
        out.append(kept)
    return out


def join_lines(lines):
    """Join the lines of a name; returns the name and its footnote numbers."""
    name, notes = "", []
    for line in lines:
        words = []
        for w in line:
            if w["y1"] - w["y0"] < NAME_HEIGHT and FOOTNOTES.match(w["t"]):
                notes += [int(x) for x in re.findall(r"\d+", w["t"])]
            else:
                words.append(w["t"])
        part = " ".join(words)
        if name.endswith("-") and part[:1].islower() and not re.match(r"(und|oder|bzw)\b", part):
            name = name[:-1] + part
        elif name.endswith("/") or name.endswith("-") and not re.match(r"(und|oder|bzw)\b", part):
            name += part
        else:
            name = f"{name} {part}".strip()
    name = re.sub(r"\s+", " ", name).strip()
    if name.count("(") > name.count(")"):  # the ")" was printed as part of the footnote
        name += ")"
    elif name.count(")") > name.count("(") and name.endswith(")"):
        name = name[:-1]
    return name, notes


def parse_page(page, page_no):
    words = [
        dict(x0=float(a), y0=float(b), x1=float(c), y1=float(d), t=html.unescape(t))
        for a, b, c, d, t in WORD.findall(page)
    ]
    left_end = {}  # y → right edge of the text so far on this line of the left half
    in_left = {}
    for w in sorted(words, key=lambda w: w["x0"]):
        ends = [k for k in left_end if abs(k - w["y0"]) < 1 and 0 <= w["x0"] - left_end[k] < 4]
        # past the middle only the directly following word of a line belongs to the left half
        in_left[id(w)] = w["x0"] < RIGHT_HALF - 5 or (
            abs(w["x0"] - RIGHT_HALF) > 0.05 and w["x0"] < 312 and bool(ends))
        if in_left[id(w)]:
            for k in ends:
                del left_end[k]
            left_end[w["y0"]] = w["x1"]
    halves = (([w for w in words if in_left[id(w)]], 155, 255),
              ([w for w in words if not in_left[id(w)]], 392, 492))
    for col, num_lo, num_hi in halves:
        # account numbers: 4 digits, all at the same x in this half (numbers in a name stand further right)
        nums = [w for w in col if re.fullmatch(r"\d{4}", w["t"]) and num_lo <= w["x0"] <= num_hi]
        if not nums:
            continue
        num_x = median_low(w["x0"] for w in nums)
        nums = sorted((w for w in nums if abs(w["x0"] - num_x) < 5), key=lambda w: w["y0"])
        for i, n in enumerate(nums):
            y_next = nums[i + 1]["y0"] if i + 1 < len(nums) else 1e9
            right = [w for w in col if w["x0"] > n["x1"] and n["y0"] - 2 < w["y0"] < y_next - 2]
            first = [w for w in right if abs(w["y0"] - n["y0"]) < 2]
            # reserved ranges ("R 0051 -59") and numbers without a name are skipped
            if not first or min(first, key=lambda w: w["x0"])["t"].startswith("-"):
                continue
            lines = text_lines(right, min(w["x0"] for w in first))
            name_lines = [lines[0]]
            for line in lines[1:]:
                if line[0]["y0"] - name_lines[-1][0]["y0"] > LINE_GAP:
                    break
                name_lines.append(line)
            flags = [f for w in sorted(col, key=lambda w: w["x0"])
                     if abs(w["y0"] - n["y0"]) < 2 and n["x0"] - 30 <= w["x0"] and w["x1"] <= n["x0"] + 0.5
                     and FLAG.match(w["t"]) for f in w["t"].split("/")]
            name, notes = join_lines(name_lines)
            # no name, or a note on functions of number ranges ("KU 2360-2368") above a class
            if not name or RANGE_NOTE.match(name):
                continue
            yield {"number": n["t"], "name": name, "flags": flags, "notes": notes, "page": page_no}


def add_parent_names(accounts):
    """"– Restlaufzeit bis 1 Jahr" only makes sense below its main account: put that name in front."""
    parent = ""
    for a in accounts:
        if re.match(r"[–-] ", a["name"]):
            a["name"] = f"{parent} – {a['name'][2:]}"
        else:
            parent = a["name"].split(" – Restlaufzeit")[0]


def main(src, out):
    pages = open(src, encoding="utf-8").read().split("<page ")[1:]
    year = read_year(pages)
    accounts = {}
    for page_no, page in enumerate(pages, 1):
        if "Kontenfunktionen:" in page:  # the legend after the last account
            break
        for a in parse_page(page, page_no):
            accounts.setdefault(a["number"], a)
    result = sorted(accounts.values(), key=lambda a: a["number"])
    add_parent_names(result)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"year": year, "accounts": result}, f, ensure_ascii=False, indent=1)
    print(f"SKR04 {year}: {len(result)} accounts parsed")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
