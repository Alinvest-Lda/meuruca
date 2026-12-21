/** A server rejection that cannot be fixed by retrying the same queued command. */
export class OfflineSyncPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineSyncPermanentError";
  }
}
