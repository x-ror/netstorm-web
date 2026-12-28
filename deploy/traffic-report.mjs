// What the journal of the server of battles tells (packages/server/src/journal.ts). deploy/traffic.sh
// feeds this file to the server's own Node; by hand: node deploy/traffic-report.mjs stats.db [days]
import { DatabaseSync } from 'node:sqlite';

const MS_PER_DAY = 86_400_000;
const [file = '/data/stats.db', days = '30'] = process.argv.slice(2);
const db = new DatabaseSync(file, { readOnly: true });
const since = Date.now() - Number(days) * MS_PER_DAY;

const show = (title, sql) => {
  const rows = db.prepare(sql).all({ since });
  console.log(`\n== ${title} ==`);

  if (rows.length) {
    console.table(rows);
  } else {
    console.log('nothing');
  }
};

const day = "date(at / 1000, 'unixepoch')";

console.log(`The last ${days} days, by UTC.`);
show(
  'Days',
  `SELECT ${day} AS day,
     count(DISTINCT ip) AS addresses,
     count(*) FILTER (WHERE kind = 'connect') AS connections,
     count(*) FILTER (WHERE kind = 'start') AS battles
   FROM event WHERE at >= :since GROUP BY day ORDER BY day`,
);
show(
  'Countries',
  `SELECT coalesce(country, '?') AS country,
     count(*) AS connections,
     count(DISTINCT ip) AS addresses
   FROM event WHERE at >= :since AND kind = 'connect' GROUP BY 1 ORDER BY 2 DESC LIMIT 30`,
);
show(
  'Battles',
  `SELECT count(*) AS ended,
     round(avg(data ->> 'seconds') / 60.0, 1) AS minutes,
     count(data ->> 'split') AS split,
     count(data ->> 'cut') AS cut_by_restart
   FROM event WHERE at >= :since AND kind = 'end'`,
);
show(
  'Players in a battle',
  `SELECT data ->> 'players' AS players, count(*) AS battles
   FROM event WHERE at >= :since AND kind = 'start' GROUP BY 1 ORDER BY 1`,
);
show(
  'Refusals',
  `SELECT data ->> 'why' AS why, count(*) AS times
   FROM event WHERE at >= :since AND kind = 'refused' GROUP BY 1 ORDER BY 2 DESC`,
);
show(
  'Accounts',
  `SELECT data ->> 'action' AS action, data ->> 'answer' AS answer, count(*) AS times
   FROM event WHERE at >= :since AND kind = 'account' GROUP BY 1, 2 ORDER BY 1, 2`,
);
show(
  'Visits of the page, by the screen',
  `SELECT coalesce(country, '?') AS country, data ->> 'screen' AS screen, count(*) AS visits
   FROM event WHERE at >= :since AND kind = 'visit' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 30`,
);
show(
  'What is played, and how it ends',
  `SELECT data ->> 'mode' AS mode, coalesce(data ->> 'mission', '') AS mission,
     count(*) FILTER (WHERE kind = 'play') AS begun,
     count(*) FILTER (WHERE data ->> 'result' = 'won') AS won,
     count(*) FILTER (WHERE data ->> 'result' = 'lost') AS lost,
     count(*) FILTER (WHERE data ->> 'result' IN ('left', 'closed')) AS left,
     round(avg(data ->> 'seconds') FILTER (WHERE kind = 'played') / 60.0, 1) AS minutes
   FROM event WHERE at >= :since AND kind IN ('play', 'played') GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 60`,
);
show(
  'Errors of the game',
  `SELECT data ->> 'message' AS message, count(*) AS times, max(${day}) AS last
   FROM event WHERE at >= :since AND kind = 'error' GROUP BY 1 ORDER BY 2 DESC LIMIT 30`,
);
show(
  'Latest events of players',
  `SELECT datetime(at / 1000, 'unixepoch') AS time, kind, session, ip, country, room, name,
     substr(data, 1, 60) AS data
   FROM event WHERE at >= :since AND session IS NOT NULL ORDER BY at DESC LIMIT 40`,
);
