-- =====================================================================
-- reports.sql -- the three reports from the proposal (Postgres).
-- Change the values marked  <-- PARAMETER  to run for someone else.
-- (The web app will pass these in as $1, $2, ... query parameters.)
-- =====================================================================

-- REPORT 1: Player Round History -- every round a player has played
-- (joins Player, Scorecard, Round, Course, HoleScore; names, not keys)
SELECT p.FirstName || ' ' || p.LastName AS player,
       r.RoundDate                       AS date,
       c.CourseName                      AS course,
       SUM(hs.Strokes)                   AS total_strokes
FROM Player p
JOIN Scorecard sc ON sc.PlayerID = p.PlayerID
JOIN Round r      ON r.RoundID   = sc.RoundID
JOIN Course c     ON c.CourseID  = r.CourseID
JOIN HoleScore hs ON hs.RoundID  = sc.RoundID AND hs.PlayerID = sc.PlayerID
WHERE p.FirstName = 'Ben' AND p.LastName = 'Carter'          -- <-- PARAMETER
GROUP BY p.FirstName, p.LastName, r.RoundID, r.RoundDate, c.CourseName
ORDER BY r.RoundDate;

-- REPORT 2: Course Leaderboard -- average score per player on a course
-- within a date range, only players with at least 2 rounds there
SELECT c.CourseName                       AS course,
       p.FirstName || ' ' || p.LastName   AS player,
       COUNT(*)                           AS rounds_played,
       ROUND(AVG(rt.total), 1)            AS avg_score
FROM (SELECT hs.RoundID, hs.PlayerID, SUM(hs.Strokes) AS total
      FROM HoleScore hs
      GROUP BY hs.RoundID, hs.PlayerID) rt
JOIN Round r  ON r.RoundID  = rt.RoundID
JOIN Course c ON c.CourseID = r.CourseID
JOIN Player p ON p.PlayerID = rt.PlayerID
WHERE c.CourseName = 'Red'                                    -- <-- PARAMETER
  AND r.RoundDate BETWEEN '2026-01-01' AND '2026-12-31'       -- <-- PARAMETERS
GROUP BY c.CourseName, p.PlayerID, p.FirstName, p.LastName
HAVING COUNT(*) >= 2
ORDER BY avg_score;

-- REPORT 3: Tournament Standings -- each match, who played, who won
-- and which match the winner advances to
SELECT t.Name                              AS tournament,
       m.BracketRound                      AS bracket_round,
       r.RoundDate                         AS date_played,
       c.CourseName                        AS course,
       STRING_AGG(p.FirstName || ' ' || p.LastName, ' vs ' ORDER BY p.LastName, p.FirstName)
                                           AS players,
       w.FirstName || ' ' || w.LastName    AS winner,
       nm.BracketRound                     AS advances_to
FROM Tournament t
JOIN TournamentMatch m        ON m.TournamentID = t.TournamentID
LEFT JOIN Round r             ON r.RoundID  = m.RoundID
LEFT JOIN Course c            ON c.CourseID = r.CourseID
LEFT JOIN Scorecard sc        ON sc.RoundID = r.RoundID
LEFT JOIN Player p            ON p.PlayerID = sc.PlayerID
LEFT JOIN Player w            ON w.PlayerID = m.WinnerPlayerID
LEFT JOIN TournamentMatch nm  ON nm.MatchID = m.NextMatchID
WHERE t.Name = 'Summer Club Championship'                     -- <-- PARAMETER
GROUP BY t.Name, m.MatchID, m.BracketRound, r.RoundDate, c.CourseName,
         w.FirstName, w.LastName, nm.BracketRound
ORDER BY r.RoundDate NULLS LAST, m.MatchID;
