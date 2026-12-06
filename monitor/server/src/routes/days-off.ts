// Days off of the current week (T2–T6), stored as an event.
import { appendEvent } from '../../../lib/events.js';
import { localDate, validDaysOff, weekOf } from '../board/time.ts';
import { DAYS_OFF_REASON, DaysOffBody } from '../../../shared/src/api.ts';
import { postRoute, send, type Route } from '../http/router.ts';

export const daysOffRoutes: Route[] = [
  postRoute('/api/days-off', DaysOffBody, ({ res, monitor, config }, body) => {
    const monday = weekOf(localDate(new Date()));
    const days = validDaysOff(body.days, monday);
    if (!days) return send(res, 400, { ok: false, reason: DAYS_OFF_REASON });
    appendEvent({ source: 'board', event: 'days-off', week: monday, days }, config.eventsPath);
    monitor.broadcast();
    return send(res, 200, { ok: true });
  }),
];
