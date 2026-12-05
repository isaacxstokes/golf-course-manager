-- schema.sql  --  Golf Course Management Database (CS 3310 Part 3)
-- PostgreSQL.  Safe to re-run: drops everything first, then rebuilds.

DROP TABLE IF EXISTS TournamentMatch CASCADE;
DROP TABLE IF EXISTS HoleScore       CASCADE;
DROP TABLE IF EXISTS Scorecard       CASCADE;
DROP TABLE IF EXISTS Round           CASCADE;
DROP TABLE IF EXISTS Hole            CASCADE;
DROP TABLE IF EXISTS Player          CASCADE;
DROP TABLE IF EXISTS Tournament      CASCADE;
DROP TABLE IF EXISTS Course          CASCADE;
DROP TABLE IF EXISTS Membership      CASCADE;
DROP FUNCTION IF EXISTS enforce_max_four_players() CASCADE;

-- MEMBERSHIP: one row per membership; a Family membership is shared by
-- several players (that is why the dues live here, not on PLAYER).
CREATE TABLE Membership (
    MembershipID    INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    Tier            VARCHAR(20) NOT NULL
                    CHECK (Tier IN ('Individual', 'Family', 'Junior')),
    JoinDate        DATE NOT NULL,
    DuesPaidThrough DATE,                       -- NULL = new / not yet paid
    CHECK (DuesPaidThrough IS NULL OR DuesPaidThrough >= JoinDate)
);

-- COURSE: the three nine-hole courses (Red, White, Blue)
CREATE TABLE Course (
    CourseID   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    CourseName VARCHAR(30) NOT NULL UNIQUE
);

-- TOURNAMENT
CREATE TABLE Tournament (
    TournamentID INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    Name         VARCHAR(100) NOT NULL,
    StartDate    DATE NOT NULL,
    EndDate      DATE NOT NULL,
    EntryFee     NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (EntryFee >= 0),
    CHECK (EndDate >= StartDate)
);

-- PLAYER: members and guests. MembershipID is NULL for a guest.
-- Deleting a membership just turns its players into guests.
CREATE TABLE Player (
    PlayerID     INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    FirstName    VARCHAR(50)  NOT NULL,
    LastName     VARCHAR(50)  NOT NULL,
    Phone        VARCHAR(20),
    Email        VARCHAR(100),
    MembershipID INT,
    FOREIGN KEY (MembershipID) REFERENCES Membership (MembershipID)
        ON DELETE SET NULL
);

-- HOLE (weak entity): identified by course + hole number 1..9.
-- Deleting a course deletes its holes.
CREATE TABLE Hole (
    CourseID       INT NOT NULL,
    HoleNumber     INT NOT NULL CHECK (HoleNumber BETWEEN 1 AND 9),
    Par            INT NOT NULL CHECK (Par BETWEEN 3 AND 5),
    Yardage        INT NOT NULL CHECK (Yardage > 0),
    HandicapRating INT NOT NULL CHECK (HandicapRating BETWEEN 1 AND 9),
    PRIMARY KEY (CourseID, HoleNumber),
    FOREIGN KEY (CourseID) REFERENCES Course (CourseID)
        ON DELETE CASCADE
);

-- ROUND: one group's outing on one course. A course that has rounds
-- cannot be deleted (RESTRICT) so history is never silently lost.
CREATE TABLE Round (
    RoundID   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    RoundDate DATE NOT NULL,
    TeeTime   TIME,
    CourseID  INT  NOT NULL,
    FOREIGN KEY (CourseID) REFERENCES Course (CourseID)
        ON DELETE RESTRICT
);

-- SCORECARD (associative entity): one player in one round.
-- Deleting a round removes its scorecards; a player who has scorecards
-- cannot be deleted (RESTRICT).
CREATE TABLE Scorecard (
    RoundID        INT NOT NULL,
    PlayerID       INT NOT NULL,
    HandicapAtTime NUMERIC(3,1) CHECK (HandicapAtTime BETWEEN 0 AND 54),
    PRIMARY KEY (RoundID, PlayerID),
    FOREIGN KEY (RoundID)  REFERENCES Round  (RoundID)  ON DELETE CASCADE,
    FOREIGN KEY (PlayerID) REFERENCES Player (PlayerID) ON DELETE RESTRICT
);

-- HOLESCORE (weak entity): strokes on one hole for one scorecard.
-- No FK to HOLE on purpose (it would need CourseID, a partial
-- dependency).  Valid hole numbers are enforced by the CHECK, and the
-- hole itself is found by joining Hole on (Round.CourseID, HoleNumber).
CREATE TABLE HoleScore (
    RoundID    INT NOT NULL,
    PlayerID   INT NOT NULL,
    HoleNumber INT NOT NULL CHECK (HoleNumber BETWEEN 1 AND 9),
    Strokes    INT NOT NULL CHECK (Strokes >= 1),
    Putts      INT          CHECK (Putts >= 0),
    PRIMARY KEY (RoundID, PlayerID, HoleNumber),
    FOREIGN KEY (RoundID, PlayerID) REFERENCES Scorecard (RoundID, PlayerID)
        ON DELETE CASCADE,
    CHECK (Putts IS NULL OR Putts <= Strokes)
);

-- TOURNAMENTMATCH: one bracket match.  NextMatchID is the recursive
-- relationship (many matches feed one next match).  Unplayed matches
-- have no round / winner yet, so those FKs are optional and SET NULL.
-- RoundID is UNIQUE: a round can be the playing of at most one match.
CREATE TABLE TournamentMatch (
    MatchID        INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BracketRound   VARCHAR(30) NOT NULL,
    TournamentID   INT NOT NULL,
    RoundID        INT UNIQUE,
    NextMatchID    INT,
    WinnerPlayerID INT,
    FOREIGN KEY (TournamentID)   REFERENCES Tournament (TournamentID)
        ON DELETE CASCADE,
    FOREIGN KEY (RoundID)        REFERENCES Round (RoundID)
        ON DELETE SET NULL,
    FOREIGN KEY (NextMatchID)    REFERENCES TournamentMatch (MatchID)
        ON DELETE SET NULL,
    FOREIGN KEY (WinnerPlayerID) REFERENCES Player (PlayerID)
        ON DELETE SET NULL,
    CHECK (NextMatchID IS NULL OR NextMatchID <> MatchID)
);

-- Business rule: a round has 1 to 4 players (assumption from proposal).
CREATE FUNCTION enforce_max_four_players() RETURNS trigger AS $$
BEGIN
    IF (SELECT COUNT(*) FROM Scorecard WHERE RoundID = NEW.RoundID) >= 4 THEN
        RAISE EXCEPTION 'A round can have at most 4 players (round %)', NEW.RoundID;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_max_four_players
    BEFORE INSERT ON Scorecard
    FOR EACH ROW EXECUTE FUNCTION enforce_max_four_players();
