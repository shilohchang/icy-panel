export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly code = 'bad_request',
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (msg: string) => new AppError(msg, 400, 'bad_request');
export const unauthorized = (msg = '未认证') => new AppError(msg, 401, 'unauthorized');
export const forbidden = (msg = '没有权限执行该操作') => new AppError(msg, 403, 'forbidden');
export const notFound = (msg = '资源不存在') => new AppError(msg, 404, 'not_found');
