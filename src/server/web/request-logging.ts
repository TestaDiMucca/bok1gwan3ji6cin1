import { LogController, type FastifyReply, type FastifyRequest } from 'fastify';

export class DebugRequestLogController extends LogController {
  override incomingRequest(request: FastifyRequest) {
    request.log.debug(requestFields(request), 'Incoming request.');
  }

  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    const fields = {
      ...requestFields(request),
      statusCode: reply.statusCode,
      responseTimeMs: Math.round(reply.elapsedTime * 100) / 100,
    };
    if (error) reply.log.error({ ...fields, err: error }, 'Request failed.');
    else request.log.debug(fields, 'Request completed.');
  }

  override defaultErrorLog(
    error: Error,
    request: FastifyRequest,
    reply: FastifyReply,
    metadata?: Record<string, unknown>,
  ) {
    const statusCode =
      typeof metadata?.statusCode === 'number' ? metadata.statusCode : reply.statusCode;
    const fields = { ...requestFields(request), statusCode, err: error };
    if (statusCode >= 500) request.log.error(fields, 'Request failed.');
    else request.log.debug(fields, 'Request rejected.');
  }

  override routeNotFound(request: FastifyRequest, reply: FastifyReply) {
    request.log.debug(
      { ...requestFields(request), statusCode: reply.statusCode },
      'Request route not found.',
    );
  }
}

function requestFields(request: FastifyRequest) {
  return {
    method: request.method,
    route: request.routeOptions.url,
  };
}
