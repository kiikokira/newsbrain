# Task 8 brief — 復習SRS＋採点

Files: app/api/analyze/grade/route.ts, lib/srs.ts, app/review/page.tsx. Test tests/srs.test.ts (wrong→tomorrow, correct→advance). Interfaces: nextReview(now,level 1-5,correct):Date, POST /api/analyze/grade {answer,rubric}->{score,pass,reason}.

Global: SRS 翌日/3日/7日/30日、正解で進行・不正解で翌日。4択/○×/穴埋め厳密、記述はOllama 0-100＋理由で70合格。attemptsに点数・理由、learnEventsに次回予定。正答率・苦手分野・未復習数.

Verify vitest + tsc, commit `feat: review srs and grading`. BASE 602f08b.
