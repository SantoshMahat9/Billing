export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const unauthorized = () => new AppError(401, 'UNAUTHORIZED', 'Please sign in');
export const forbidden = () => new AppError(403, 'FORBIDDEN', 'You do not have permission to do this');
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);

export function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
