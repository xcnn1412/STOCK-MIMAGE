-- เพิ่มประเภทเอกสาร 'EC' (หนังสือรับรองการทำงาน) — ไม่รัน = สร้างเอกสาร EC ไม่ได้
-- CHECK ของ documents.doc_type เป็นรายการตายตัว (ขยายล่าสุดใน 20260918_add_up_doc_type.sql) · รันซ้ำได้

ALTER TABLE documents
  DROP CONSTRAINT IF EXISTS documents_doc_type_check;

ALTER TABLE documents
  ADD CONSTRAINT documents_doc_type_check
  CHECK (doc_type IN (
    'QT','JO','IV','TX','RC','CN','PO','CT','DN','MM','EL','JA','IA','RS','SC','EC','UP'));
