# Expected results for the bank fixtures

Written by hand together with the statements (not produced by PayDay). Names are invented; the IBANs are
public documentation examples.

`<statement>.csv`: booking_date;value_date;amount;name;iban;purpose (amounts in German format, oldest first).

GLS account, January 2026 (the same month as CAMT, MT940 and CSV):
opening 10.000,00 − 1.190,00 + 2.380,00 − 59,50 − 25,00 − 25,00 − 12,90 − 500,00 + 1.071,00 = 11.638,60 closing.

GLS overlap file, 20 January to 10 February: opening 11.067,60 (balance after the six bookings up to
15 January) − 500,00 + 1.071,00 − 1.190,00 − 59,50 = 10.389,10. New against January: the two February bookings.

GLS file with a gap, 15 to 28 February: opening 10.000,00 instead of 10.389,10; missing 11 to 14 February.

DKB: closing 5.765,21 = 5.000,00 + 3,21 + 1.000,00 − 238,00; one pending booking is skipped.
ING: closing 1.820,00 = 1.000,00 + 1.050,00 − 50,00 − 180,00.

Beispielbank (invented CSV, read with import-configs/beispielbank.yaml): 5.000,00 − 1.190,00 + 500,50 − 25,00 = 4.285,50.

GLS, anonymised (camt052/gls-anonymous-2026-q4.xml): a real export with invented names, IBANs, references, texts and
amounts; dates and structure are kept. 21.185,76 − 12.370,16 = 8.815,60. `gls-anonymous-2026-q4-rules.csv`: count and sum
per rule of packages/server/test/bank-rules-api.test.ts, calculated from the XML with a separate script, not with PayDay.
The Zins and Tilgung in the purposes of the three loan instalments are invented and add up to 2.256,00 each, as in the
real export: 1.341,42 + 914,58; 1.338,10 + 917,90; 1.334,77 + 921,23 (Zins 4.014,29, Tilgung 2.753,71).
