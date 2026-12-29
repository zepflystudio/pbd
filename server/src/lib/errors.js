export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}
export const bad = (msg, extra) => new HttpError(400, msg, extra);
export const forbidden = (msg = 'Aapko is kaam ki permission nahi hai') => new HttpError(403, msg);
export const notFound = (msg = 'Record nahi mila') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);
