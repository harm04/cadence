/** An error whose message is safe and useful to show to the person. */
export class HiringError extends Error {
  readonly userFacing = true;
  constructor(message: string) {
    super(message);
    this.name = 'HiringError';
  }
}
