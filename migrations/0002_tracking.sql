-- When the lead last replied by email (detected on emails to contact@)
ALTER TABLE leads ADD COLUMN replied_at TEXT;
-- When Hanieh marked them contacted (button in email or dashboard)
ALTER TABLE leads ADD COLUMN contacted_at TEXT;
