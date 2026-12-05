-- populate.sql  --  sample data for the Golf Course Management Database
-- Run AFTER schema.sql.  No IDs are typed by hand: identity columns
-- generate them, and every later INSERT looks parents up by name/date.

-- Courses
INSERT INTO Course (CourseName) VALUES ('Red'), ('White'), ('Blue');

-- Holes (all nine holes for each course)
INSERT INTO Hole (CourseID, HoleNumber, Par, Yardage, HandicapRating)
SELECT c.CourseID, t.n, t.par, t.yds, t.hcp
FROM (VALUES
    ('Red', ARRAY[4,4,3,5,4,4,3,5,4], ARRAY[365,340,155,510,380,395,170,520,350], ARRAY[3,5,9,1,4,2,8,6,7]),
    ('White', ARRAY[4,3,4,5,4,3,4,5,4], ARRAY[355,160,370,495,385,150,360,505,375], ARRAY[4,8,3,1,2,9,5,6,7]),
    ('Blue', ARRAY[5,4,3,4,4,3,5,4,4], ARRAY[530,375,165,350,390,145,515,365,385], ARRAY[2,4,9,6,3,8,1,5,7])
) AS v(course, pars, yds, hcps)
JOIN Course c ON c.CourseName = v.course
CROSS JOIN LATERAL unnest(v.pars, v.yds, v.hcps) WITH ORDINALITY AS t(par, yds, hcp, n);

-- Memberships (the Family one is shared by three players)
INSERT INTO Membership (Tier, JoinDate, DuesPaidThrough) VALUES
    ('Individual', '2023-04-01', '2026-12-31'),
    ('Individual', '2024-03-15', '2026-12-31'),
    ('Family', '2022-05-01', '2027-03-31'),
    ('Junior', '2025-06-01', '2026-12-31'),
    ('Individual', '2026-10-15', NULL),
    ('Individual', '2021-07-10', '2025-12-31');

-- Players (members + guests; guests have no membership)
INSERT INTO Player (FirstName, LastName, Phone, Email, MembershipID)
SELECT v.fn, v.ln, v.phone, v.email, m.MembershipID
FROM (VALUES
    ('Ben', 'Carter', '515-555-0101', 'ben.carter@example.com', 'Individual', '2023-04-01'::date),
    ('Maria', 'Lopez', '515-555-0102', 'maria.lopez@example.com', 'Individual', '2024-03-15'),
    ('Tom', 'Johnson', '515-555-0103', 'tom.johnson@example.com', 'Family', '2022-05-01'),
    ('Linda', 'Johnson', '515-555-0104', 'linda.johnson@example.com', 'Family', '2022-05-01'),
    ('Jake', 'Johnson', '515-555-0105', NULL, 'Family', '2022-05-01'),
    ('Emma', 'Wright', '515-555-0106', NULL, 'Junior', '2025-06-01'),
    ('Dan', 'Okafor', '515-555-0107', 'dan.okafor@example.com', 'Individual', '2026-10-15'),
    ('Sarah', 'Kim', '515-555-0108', 'sarah.kim@example.com', 'Individual', '2021-07-10'),
    ('Priya', 'Patel', '515-555-0109', 'priya.patel@example.com', NULL, NULL),
    ('Marcus', 'Reed', '515-555-0110', NULL, NULL, NULL),
    ('Hannah', 'Brooks', '515-555-0111', 'hannah.brooks@example.com', NULL, NULL),
    ('Leo', 'Nguyen', '515-555-0112', NULL, NULL, NULL)
) AS v(fn, ln, phone, email, tier, joined)
LEFT JOIN Membership m ON m.Tier = v.tier AND m.JoinDate = v.joined::date;

-- Tournaments
INSERT INTO Tournament (Name, StartDate, EndDate, EntryFee) VALUES
    ('Summer Club Championship', '2026-08-08', '2026-08-09', 25.00),
    ('Fall Classic', '2026-11-21', '2026-11-22', 30.00);

-- Rounds
INSERT INTO Round (RoundDate, TeeTime, CourseID)
SELECT v.rdate::date, v.tee::time, c.CourseID
FROM (VALUES
    ('2026-05-02', '08:00', 'Red'),
    ('2026-05-09', '09:30', 'White'),
    ('2026-05-16', '10:00', 'Red'),
    ('2026-06-06', '08:30', 'Blue'),
    ('2026-06-20', '09:00', 'White'),
    ('2026-07-04', '07:45', 'Red'),
    ('2026-07-18', '10:30', 'Blue'),
    ('2026-08-01', '08:00', 'White'),
    ('2026-08-08', '08:00', 'Red'),
    ('2026-08-08', '08:12', 'Red'),
    ('2026-08-09', '09:00', 'White'),
    ('2026-09-12', '09:00', 'Blue'),
    ('2026-10-03', '11:00', 'Red'),
    ('2026-10-24', '08:30', 'White')
) AS v(rdate, tee, course)
JOIN Course c ON c.CourseName = v.course;

-- Scorecards (1-4 players per round)
INSERT INTO Scorecard (RoundID, PlayerID, HandicapAtTime)
SELECT r.RoundID, p.PlayerID, v.hcap
FROM (VALUES
    ('2026-05-02', '08:00', 'Red', 'Ben', 'Carter', 5.6),
    ('2026-05-02', '08:00', 'Red', 'Maria', 'Lopez', 8.3),
    ('2026-05-09', '09:30', 'White', 'Tom', 'Johnson', 6.5),
    ('2026-05-09', '09:30', 'White', 'Linda', 'Johnson', 11.0),
    ('2026-05-09', '09:30', 'White', 'Jake', 'Johnson', 12.8),
    ('2026-05-09', '09:30', 'White', 'Emma', 'Wright', 13.7),
    ('2026-05-16', '10:00', 'Red', 'Ben', 'Carter', 5.6),
    ('2026-05-16', '10:00', 'Red', 'Priya', 'Patel', 11.9),
    ('2026-06-06', '08:30', 'Blue', 'Maria', 'Lopez', 8.3),
    ('2026-06-06', '08:30', 'Blue', 'Marcus', 'Reed', 15.5),
    ('2026-06-20', '09:00', 'White', 'Ben', 'Carter', 5.6),
    ('2026-06-20', '09:00', 'White', 'Tom', 'Johnson', 6.5),
    ('2026-06-20', '09:00', 'White', 'Sarah', 'Kim', 7.4),
    ('2026-07-04', '07:45', 'Red', 'Linda', 'Johnson', 11.0),
    ('2026-07-04', '07:45', 'Red', 'Hannah', 'Brooks', 9.2),
    ('2026-07-04', '07:45', 'Red', 'Jake', 'Johnson', 12.8),
    ('2026-07-18', '10:30', 'Blue', 'Ben', 'Carter', 5.6),
    ('2026-07-18', '10:30', 'Blue', 'Maria', 'Lopez', 8.3),
    ('2026-07-18', '10:30', 'Blue', 'Tom', 'Johnson', 6.5),
    ('2026-08-01', '08:00', 'White', 'Sarah', 'Kim', 7.4),
    ('2026-08-01', '08:00', 'White', 'Leo', 'Nguyen', 14.6),
    ('2026-08-08', '08:00', 'Red', 'Ben', 'Carter', 5.6),
    ('2026-08-08', '08:00', 'Red', 'Maria', 'Lopez', 8.3),
    ('2026-08-08', '08:12', 'Red', 'Tom', 'Johnson', 6.5),
    ('2026-08-08', '08:12', 'Red', 'Sarah', 'Kim', 7.4),
    ('2026-08-09', '09:00', 'White', 'Ben', 'Carter', 5.6),
    ('2026-08-09', '09:00', 'White', 'Sarah', 'Kim', 7.4),
    ('2026-09-12', '09:00', 'Blue', 'Emma', 'Wright', 13.7),
    ('2026-09-12', '09:00', 'Blue', 'Jake', 'Johnson', 12.8),
    ('2026-10-03', '11:00', 'Red', 'Ben', 'Carter', 5.6),
    ('2026-10-03', '11:00', 'Red', 'Maria', 'Lopez', 8.3),
    ('2026-10-03', '11:00', 'Red', 'Priya', 'Patel', 11.9),
    ('2026-10-03', '11:00', 'Red', 'Hannah', 'Brooks', 9.2),
    ('2026-10-24', '08:30', 'White', 'Dan', 'Okafor', 10.1),
    ('2026-10-24', '08:30', 'White', 'Leo', 'Nguyen', 14.6),
    ('2026-10-24', '08:30', 'White', 'Marcus', 'Reed', 15.5)
) AS v(rdate, tee, course, fn, ln, hcap)
JOIN Course c ON c.CourseName = v.course
JOIN Round  r ON r.RoundDate = v.rdate::date AND r.TeeTime = v.tee::time AND r.CourseID = c.CourseID
JOIN Player p ON p.FirstName = v.fn AND p.LastName = v.ln;

-- Hole-by-hole scores: strokes and putts for holes 1..9
INSERT INTO HoleScore (RoundID, PlayerID, HoleNumber, Strokes, Putts)
SELECT r.RoundID, p.PlayerID, t.n, t.strokes, t.putts
FROM (VALUES
    ('2026-05-02', '08:00', 'Red', 'Ben', 'Carter', ARRAY[4,4,4,6,4,4,3,5,4], ARRAY[2,1,3,2,2,2,3,1,1]),
    ('2026-05-02', '08:00', 'Red', 'Maria', 'Lopez', ARRAY[5,5,4,5,5,5,4,5,4], ARRAY[2,3,1,2,1,2,2,3,2]),
    ('2026-05-09', '09:30', 'White', 'Tom', 'Johnson', ARRAY[5,4,5,6,5,4,4,6,5], ARRAY[1,2,2,2,2,2,2,2,2]),
    ('2026-05-09', '09:30', 'White', 'Linda', 'Johnson', ARRAY[6,3,6,6,5,3,5,6,6], ARRAY[2,2,1,1,3,3,3,3,2]),
    ('2026-05-09', '09:30', 'White', 'Jake', 'Johnson', ARRAY[5,5,5,6,6,3,6,6,6], ARRAY[2,2,3,2,2,2,2,3,2]),
    ('2026-05-09', '09:30', 'White', 'Emma', 'Wright', ARRAY[6,5,5,6,5,4,6,7,4], ARRAY[2,3,1,1,1,3,3,2,2]),
    ('2026-05-16', '10:00', 'Red', 'Ben', 'Carter', ARRAY[5,5,4,6,4,4,3,6,5], ARRAY[2,2,1,2,1,2,1,2,2]),
    ('2026-05-16', '10:00', 'Red', 'Priya', 'Patel', ARRAY[6,5,4,6,4,5,3,5,6], ARRAY[1,2,2,2,2,2,1,3,3]),
    ('2026-06-06', '08:30', 'Blue', 'Maria', 'Lopez', ARRAY[6,5,3,4,4,4,5,5,4], ARRAY[2,2,1,1,2,2,2,2,2]),
    ('2026-06-06', '08:30', 'Blue', 'Marcus', 'Reed', ARRAY[7,6,4,6,5,4,6,5,5], ARRAY[2,3,3,2,2,2,2,2,1]),
    ('2026-06-20', '09:00', 'White', 'Ben', 'Carter', ARRAY[5,4,4,5,5,4,4,5,5], ARRAY[2,3,1,2,2,2,3,2,2]),
    ('2026-06-20', '09:00', 'White', 'Tom', 'Johnson', ARRAY[5,3,5,5,4,4,4,5,4], ARRAY[2,3,2,2,2,1,2,2,3]),
    ('2026-06-20', '09:00', 'White', 'Sarah', 'Kim', ARRAY[5,4,5,5,5,4,5,6,5], ARRAY[1,2,2,3,2,2,2,2,2]),
    ('2026-07-04', '07:45', 'Red', 'Linda', 'Johnson', ARRAY[5,5,4,6,5,6,4,6,6], ARRAY[1,2,1,1,2,1,2,2,1]),
    ('2026-07-04', '07:45', 'Red', 'Hannah', 'Brooks', ARRAY[4,4,3,5,4,5,4,5,6], ARRAY[2,2,2,3,2,1,2,2,3]),
    ('2026-07-04', '07:45', 'Red', 'Jake', 'Johnson', ARRAY[5,5,5,7,5,5,4,6,5], ARRAY[3,1,2,1,2,2,2,2,2]),
    ('2026-07-18', '10:30', 'Blue', 'Ben', 'Carter', ARRAY[5,4,4,4,5,3,6,5,4], ARRAY[1,2,2,2,2,2,2,2,3]),
    ('2026-07-18', '10:30', 'Blue', 'Maria', 'Lopez', ARRAY[5,5,4,4,5,4,5,4,5], ARRAY[2,2,2,2,3,3,2,1,2]),
    ('2026-07-18', '10:30', 'Blue', 'Tom', 'Johnson', ARRAY[6,5,3,4,5,3,6,5,5], ARRAY[3,2,3,3,3,1,3,2,1]),
    ('2026-08-01', '08:00', 'White', 'Sarah', 'Kim', ARRAY[4,4,5,6,5,4,4,6,5], ARRAY[2,2,3,1,1,3,2,1,2]),
    ('2026-08-01', '08:00', 'White', 'Leo', 'Nguyen', ARRAY[5,5,5,6,6,4,5,6,6], ARRAY[2,3,3,2,2,2,2,3,2]),
    ('2026-08-08', '08:00', 'Red', 'Ben', 'Carter', ARRAY[4,5,3,6,5,4,4,6,5], ARRAY[1,3,3,2,2,2,1,1,2]),
    ('2026-08-08', '08:00', 'Red', 'Maria', 'Lopez', ARRAY[6,4,3,7,4,4,5,6,5], ARRAY[2,3,2,2,3,2,3,2,3]),
    ('2026-08-08', '08:12', 'Red', 'Tom', 'Johnson', ARRAY[5,5,3,5,5,5,4,6,5], ARRAY[1,2,2,2,2,3,1,2,2]),
    ('2026-08-08', '08:12', 'Red', 'Sarah', 'Kim', ARRAY[5,5,3,5,5,5,4,5,5], ARRAY[2,2,2,2,2,2,2,2,2]),
    ('2026-08-09', '09:00', 'White', 'Ben', 'Carter', ARRAY[5,3,5,5,4,3,5,5,5], ARRAY[2,2,3,2,1,2,2,2,2]),
    ('2026-08-09', '09:00', 'White', 'Sarah', 'Kim', ARRAY[4,3,5,6,4,4,4,6,5], ARRAY[3,3,3,2,2,2,2,2,1]),
    ('2026-09-12', '09:00', 'Blue', 'Emma', 'Wright', ARRAY[6,5,5,5,5,3,6,6,5], ARRAY[2,2,2,1,2,2,3,1,2]),
    ('2026-09-12', '09:00', 'Blue', 'Jake', 'Johnson', ARRAY[5,4,3,5,6,5,6,5,6], ARRAY[2,2,3,2,3,2,3,2,2]),
    ('2026-10-03', '11:00', 'Red', 'Ben', 'Carter', ARRAY[5,4,3,6,4,4,3,6,5], ARRAY[2,2,2,2,3,1,2,2,2]),
    ('2026-10-03', '11:00', 'Red', 'Maria', 'Lopez', ARRAY[5,4,3,6,5,5,4,6,5], ARRAY[3,2,2,2,2,2,1,2,3]),
    ('2026-10-03', '11:00', 'Red', 'Priya', 'Patel', ARRAY[6,4,4,6,6,5,5,6,4], ARRAY[1,2,2,2,2,1,2,2,2]),
    ('2026-10-03', '11:00', 'Red', 'Hannah', 'Brooks', ARRAY[5,4,3,5,5,5,4,7,4], ARRAY[2,2,1,2,2,1,1,2,3]),
    ('2026-10-24', '08:30', 'White', 'Dan', 'Okafor', ARRAY[5,3,5,6,5,4,5,5,5], ARRAY[2,3,2,3,2,3,3,2,1]),
    ('2026-10-24', '08:30', 'White', 'Leo', 'Nguyen', ARRAY[5,5,5,6,6,4,6,6,6], ARRAY[3,2,2,2,2,2,1,3,2]),
    ('2026-10-24', '08:30', 'White', 'Marcus', 'Reed', ARRAY[6,4,5,6,6,5,6,7,5], ARRAY[3,2,1,2,2,2,3,1,2])
) AS v(rdate, tee, course, fn, ln, strokes, putts)
JOIN Course c ON c.CourseName = v.course
JOIN Round  r ON r.RoundDate = v.rdate::date AND r.TeeTime = v.tee::time AND r.CourseID = c.CourseID
JOIN Player p ON p.FirstName = v.fn AND p.LastName = v.ln
CROSS JOIN LATERAL unnest(v.strokes, v.putts) WITH ORDINALITY AS t(strokes, putts, n);

-- Tournament brackets
-- Summer Club Championship: two semifinals feed the final (all played).
INSERT INTO TournamentMatch (BracketRound, TournamentID, RoundID, NextMatchID, WinnerPlayerID)
SELECT 'Final', tr.TournamentID, r.RoundID, NULL, p.PlayerID
FROM Tournament tr, Round r
JOIN Course c ON c.CourseID = r.CourseID, Player p
WHERE tr.Name = 'Summer Club Championship'
  AND r.RoundDate = '2026-08-09' AND r.TeeTime = '09:00' AND c.CourseName = 'White'
  AND p.FirstName = 'Ben' AND p.LastName = 'Carter';

INSERT INTO TournamentMatch (BracketRound, TournamentID, RoundID, NextMatchID, WinnerPlayerID)
SELECT 'Semifinal', tr.TournamentID, r.RoundID, f.MatchID, p.PlayerID
FROM Tournament tr
JOIN TournamentMatch f ON f.TournamentID = tr.TournamentID AND f.BracketRound = 'Final',
     Round r JOIN Course c ON c.CourseID = r.CourseID, Player p
WHERE tr.Name = 'Summer Club Championship'
  AND r.RoundDate = '2026-08-08' AND r.TeeTime = '08:00' AND c.CourseName = 'Red'
  AND p.FirstName = 'Ben' AND p.LastName = 'Carter';

INSERT INTO TournamentMatch (BracketRound, TournamentID, RoundID, NextMatchID, WinnerPlayerID)
SELECT 'Semifinal', tr.TournamentID, r.RoundID, f.MatchID, p.PlayerID
FROM Tournament tr
JOIN TournamentMatch f ON f.TournamentID = tr.TournamentID AND f.BracketRound = 'Final',
     Round r JOIN Course c ON c.CourseID = r.CourseID, Player p
WHERE tr.Name = 'Summer Club Championship'
  AND r.RoundDate = '2026-08-08' AND r.TeeTime = '08:12' AND c.CourseName = 'Red'
  AND p.FirstName = 'Sarah' AND p.LastName = 'Kim';

-- Fall Classic: bracket is set up but nothing has been played yet
-- (no round, no winner), so those columns stay NULL.
INSERT INTO TournamentMatch (BracketRound, TournamentID)
SELECT 'Final', TournamentID FROM Tournament WHERE Name = 'Fall Classic';

INSERT INTO TournamentMatch (BracketRound, TournamentID, NextMatchID)
SELECT 'Semifinal', tr.TournamentID, f.MatchID
FROM Tournament tr
JOIN TournamentMatch f ON f.TournamentID = tr.TournamentID AND f.BracketRound = 'Final'
CROSS JOIN generate_series(1, 2)
WHERE tr.Name = 'Fall Classic';
