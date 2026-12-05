-- auth.sql -- login accounts for the web application (CS 3311 security layer).
-- This table is application plumbing, not part of the golf data model, so it lives in its own
-- file and never touches the nine tables in schema.sql. Safe to run more than once.

CREATE TABLE IF NOT EXISTS AppUser (
    AppUserID      INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    Username       VARCHAR(50)  NOT NULL UNIQUE CHECK (Username = lower(Username)),
    PasswordHash   VARCHAR(300) NOT NULL,
    Role           VARCHAR(10)  NOT NULL CHECK (Role IN ('admin', 'staff', 'viewer')),
    FailedLogins   INT          NOT NULL DEFAULT 0,
    LockedUntil    TIMESTAMPTZ,
    CreatedAt      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
