import { randomUUID } from 'node:crypto';

export const MAX_STOPS = 30;
export const now = () => new Date().toISOString();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function required(value, kind = 'Trip') {
  if (!value) throw new HttpError(404, kind + ' not found.');
  return value;
}

export function label(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80 || value.includes('\0')) {
    throw new HttpError(400, 'Enter 1 to 80 characters.');
  }
  return value.trim();
}

export function checkCapacity(count) {
  if (count > MAX_STOPS) throw new HttpError(400, 'A trip can have up to 30 stops.');
}

export function newStop(name) {
  const time = now();
  return { id: randomUUID(), name: label(name), visited: false, created_at: time, updated_at: time };
}

export function newTrip({ title, stops = [] }) {
  if (!Array.isArray(stops)) throw new HttpError(400, 'Stops must be a list of names.');
  checkCapacity(stops.length);
  const time = now();
  return {
    id: randomUUID(), title: label(title), created_at: time, updated_at: time,
    stops: stops.map(newStop)
  };
}

export function byDate(a, b) {
  return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
}
