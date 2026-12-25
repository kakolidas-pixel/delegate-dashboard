export class CrisisError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
export const refuse = (message: string, status?: number): never => {
  throw new CrisisError(message, status);
};
export const stale = () => new CrisisError("This changed before your action arrived. Nothing was done. Check it and repeat if still needed.", 409);
