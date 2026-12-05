-- files.sql -- scorecard photos and PDFs attached to rounds (CS 3311 secure file handling).
-- Like auth.sql, this is application plumbing: it adds one table and does not change the nine
-- tables in schema.sql. Safe to run more than once. Run it after schema.sql and auth.sql.
--
-- Files are stored in the database (BYTEA), not on disk, so there is no file path for an attacker
-- to traverse or overwrite, a backup of the database is a backup of the files, and deleting a
-- round deletes its attachments in the same transaction.

CREATE TABLE IF NOT EXISTS RoundAttachment (
    AttachmentID  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    RoundID       INT          NOT NULL REFERENCES Round(RoundID) ON DELETE CASCADE,
    FileName      VARCHAR(100) NOT NULL,                       -- sanitised display name, never used as a path
    ContentType   VARCHAR(20)  NOT NULL
                  CHECK (ContentType IN ('image/png', 'image/jpeg', 'application/pdf')),
    SizeBytes     INT          NOT NULL CHECK (SizeBytes BETWEEN 1 AND 2097152),
    Sha256        CHAR(64)     NOT NULL,                       -- fingerprint, also stops duplicate uploads
    Data          BYTEA        NOT NULL,
    UploadedBy    INT          REFERENCES AppUser(AppUserID) ON DELETE SET NULL,
    UploadedAt    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (RoundID, Sha256),
    CHECK (octet_length(Data) = SizeBytes)
);

CREATE INDEX IF NOT EXISTS idx_roundattachment_round ON RoundAttachment (RoundID);
