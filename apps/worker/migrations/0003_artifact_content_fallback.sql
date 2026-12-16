-- Migration 0003: Allow storing artifact bodies directly in D1 when R2 is not yet enabled (zero-card Bootstrap mode)
ALTER TABLE artifacts ADD COLUMN content TEXT;
