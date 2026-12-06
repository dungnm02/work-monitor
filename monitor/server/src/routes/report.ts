// The estimate report as plain text (the board's copy button).
import { readEvents } from '../../../lib/events.js';
import { estimateReport, localDate } from '../board/time.ts';
import { getRoute, send, type Route } from '../http/router.ts';

export const reportRoutes: Route[] = [
  getRoute('/api/report', ({ res, monitor, config }) => {
    const s = monitor.state();
    return send(res, 200, estimateReport(s.cards, readEvents(config.eventsPath), { sprint: s.sprint && s.sprint.name, today: localDate(new Date()) }), 'text/plain; charset=utf-8');
  }),
];
