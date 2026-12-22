-- Logo per company (PLAN A3c): base64 of a PNG, JPEG or WebP file, checked by the server.
ALTER TABLE company ADD COLUMN logo_mime text;
ALTER TABLE company ADD COLUMN logo_data text;
