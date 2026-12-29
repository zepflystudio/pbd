// In-process event bus. Automation rules subscribe to entity events (e.g. attendance.created).
import { EventEmitter } from 'node:events';
export const bus = new EventEmitter();
bus.setMaxListeners(50);
export function emit(type, payload) {
  setImmediate(() => { try { bus.emit(type, payload); bus.emit('*', type, payload); } catch (e) { console.error('[event]', type, e.message); } });
}
