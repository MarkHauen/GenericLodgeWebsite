'use strict';
// Format event dates using the lodge's IANA timezone, independent of the server.
function dateParts(date, timeZone) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}
function dateKey(date, timeZone) {
  const p = dateParts(date, timeZone);
  return String(p.year) + String(p.month).padStart(2, '0') + String(p.day).padStart(2, '0');
}
function eventStart(date, hours, minutes, timeZone) {
  const p = dateParts(date, timeZone);
  const target = Date.UTC(p.year, p.month - 1, p.day, hours, minutes);
  let instant = target;
  for (let i = 0; i < 4; i++) {
    const local = dateParts(new Date(instant), timeZone);
    const difference = target - Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    if (!difference) return new Date(instant);
    instant += difference;
  }
  throw new Error('Event time does not exist in the lodge timezone (daylight saving transition).');
}
module.exports = { dateKey, eventStart };
