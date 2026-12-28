#!/usr/bin/env python3
"""Writes the invented sample documents of Vermögen GmbH (small PDFs, one PNG). Fixed: the same files every time.

    python3 tests/fixtures/scripts/vermoegen_documents.py
"""
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "tenants/demo/companies/vermoegen-gmbh/documents"

PDFS = {
    "Rechnung SB-2024-017.pdf": ["Steuerkanzlei Berg", "Rechnung SB-2024-017 vom 15.02.2024", "Jahresabschluss 2023", "Gesamtbetrag: 1.500,00 EUR"],
    "Hausverwaltung Quartal 1.pdf": ["Hausverwaltung Krause", "Rechnung HV-24-1 vom 14.03.2024", "Verwaltung 1. Quartal 2024", "Gesamtbetrag: 450,00 EUR"],
    "2024-03-31 Kontoauszug.pdf": ["Sparkasse", "Kontoauszug 3/2024", "Kontoführung 9,90 EUR"],
    "Police 2024.pdf": ["Gebäudeversicherung AG", "Beitragsrechnung G-5512 vom 28.03.2024", "Gesamtbetrag: 612,00 EUR"],
}


def pdf(lines: list[str]) -> bytes:
    text = " T* ".join("(" + s.replace("(", r"\(").replace(")", r"\)") + ") Tj" for s in lines)
    stream = f"BT /F1 14 Tf 20 TL 60 760 Td {text} ET".encode("cp1252")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, o)
    start = len(out)
    out += b"xref\n0 6\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % start


def png(width: int, height: int) -> bytes:
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    # grey "receipt": white with dark lines
    rows = b"".join(b"\0" + bytes(40 if y % 16 == 8 and 10 < x < width - 10 else 245 for x in range(width)) for y in range(height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 0)) + chunk(b"IEND", b"")


OUT.mkdir(exist_ok=True)
for name, lines in PDFS.items():
    (OUT / name).write_bytes(pdf(lines))
(OUT / "Quittung 23,80.png").write_bytes(png(120, 160))
