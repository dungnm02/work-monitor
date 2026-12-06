// The one error type a port method throws. Routes turn it into a Vietnamese message, so no service's own
// error strings leak to the UI (docs/11-external-services.md section 4).
export type ServiceErrorCode = 'auth' | 'not-found' | 'unsupported' | 'timeout' | 'bad-output' | 'failed';

export class ServiceError extends Error {
  readonly service: string;
  readonly code: ServiceErrorCode;

  constructor(service: string, code: ServiceErrorCode, message: string) {
    super(message);
    this.name = 'ServiceError';
    this.service = service;
    this.code = code;
  }
}
