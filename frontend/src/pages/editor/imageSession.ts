// One scope per mounted editor, never shared across tabs or board loads.
const sessions = new WeakMap<object, AbortController>();
export function imageSignal(owner: object) {
  let controller = sessions.get(owner);
  if (!controller) {
    controller = new AbortController();
    sessions.set(owner, controller);
  }
  return controller.signal;
}
export function disposeImages(owner: object) {
  sessions.get(owner)?.abort();
  sessions.delete(owner);
}
